//! # Parallax
//!
//! A SEP-40 price guard for Stellar lending. Parallax reads the same asset
//! from several independent oracles, normalises their decimals, ignores
//! stale or broken readings, and answers with the median only when enough
//! of them agree. When they do not, it answers with no price at all, which
//! a lending pool treats as "pause", instead of a wrong one.
//!
//! Because Parallax speaks SEP-40, a pool such as Blend points its oracle
//! at Parallax exactly as it would at a single oracle.

#![no_std]

mod errors;
mod events;
mod feeds;
mod guard;
mod math;
mod storage;
mod types;

#[cfg(test)]
mod test;

use soroban_sdk::{contract, contractimpl, panic_with_error, Address, Env, Vec};

pub use errors::Error;
pub use types::{
    Asset, Change, Config, Feed, OutlierPolicy, Pending, PriceData, ReadStatus, Reading, Report,
    Source, Verdict,
};

use events::{
    AssetAdded, BaselineStored, ChangeCancelled, ChangeExecuted, ChangeProposed, OutlierDropped,
    Refused,
};
use math::{clamp_to, MAX_SOURCES};

/// The most assets one Parallax instance guards.
pub const MAX_ASSETS: u32 = 32;
/// The longest timelock that can be set: 30 days.
pub const MAX_TIMELOCK: u64 = 30 * 24 * 60 * 60;
/// The most decimals Parallax itself reports.
pub const MAX_DECIMALS: u32 = 18;

#[contract]
pub struct Parallax;

#[contractimpl]
impl Parallax {
    /// Set up the guard.
    ///
    /// - `admin` may add assets and propose changes; changes wait `timelock`
    ///   seconds before anyone can execute them.
    /// - `base`, `decimals` and `resolution` are what SEP-40 callers see.
    pub fn __constructor(
        env: Env,
        admin: Address,
        base: Asset,
        decimals: u32,
        resolution: u32,
        timelock: u64,
        config: Config,
    ) {
        if decimals > MAX_DECIMALS || resolution == 0 || timelock > MAX_TIMELOCK {
            panic_with_error!(&env, Error::InvalidParams);
        }
        check_config(&env, &config);
        storage::set_admin(&env, &admin);
        storage::set_base(&env, &base);
        storage::set_decimals(&env, decimals);
        storage::set_resolution(&env, resolution);
        storage::set_timelock(&env, timelock);
        storage::set_config(&env, &config);
        storage::bump_instance(&env);
    }

    // ---------------------------------------------------------------
    // SEP-40
    // ---------------------------------------------------------------

    /// SEP-40: the asset prices are quoted in.
    pub fn base(env: Env) -> Asset {
        storage::base(&env)
    }

    /// SEP-40: every asset Parallax guards.
    pub fn assets(env: Env) -> Vec<Asset> {
        storage::assets(&env)
    }

    /// SEP-40: decimals of every price Parallax returns.
    pub fn decimals(env: Env) -> u32 {
        storage::decimals(&env)
    }

    /// SEP-40: seconds between baseline checkpoints.
    pub fn resolution(env: Env) -> u32 {
        storage::resolution(&env)
    }

    /// SEP-40: the guarded price, or `None` when Parallax refuses.
    ///
    /// This is the call a Blend pool makes. A refusal emits a `refused`
    /// event, and each ignored outlier an `outlier` event.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        storage::bump_instance(&env);
        let report = guard::evaluate(&env, &asset, true);
        if report.verdict == Verdict::Accepted {
            for reading in report.readings.iter() {
                if reading.status == ReadStatus::Outlier {
                    OutlierDropped {
                        asset: asset.clone(),
                        label: reading.label,
                        deviation_bps: reading.deviation_bps,
                    }
                    .publish(&env);
                }
            }
            Some(PriceData {
                price: report.price,
                timestamp: report.timestamp,
            })
        } else {
            let fresh = report
                .readings
                .iter()
                .filter(|r| r.status == ReadStatus::Agrees || r.status == ReadStatus::Outlier)
                .count() as u32;
            Refused {
                asset,
                verdict: report.verdict,
                fresh,
            }
            .publish(&env);
            None
        }
    }

    /// SEP-40: the price at `timestamp`. Parallax keeps no price history, so
    /// it answers only for the latest checkpoint's timestamp.
    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        storage::baseline(&env, &asset).filter(|b| b.timestamp == timestamp)
    }

    /// SEP-40: the last `records` prices. Parallax keeps no history, so this
    /// returns at most the current guarded price.
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        if records == 0 {
            return None;
        }
        let report = guard::evaluate(&env, &asset, true);
        if report.verdict != Verdict::Accepted {
            return None;
        }
        let mut out = Vec::new(&env);
        out.push_back(PriceData {
            price: report.price,
            timestamp: report.timestamp,
        });
        Some(out)
    }

    // ---------------------------------------------------------------
    // Explanations
    // ---------------------------------------------------------------

    /// Everything `lastprice` would decide, with every source's reading and
    /// why it was used or ignored. Emits nothing.
    pub fn check(env: Env, asset: Asset) -> Report {
        guard::evaluate(&env, &asset, true)
    }

    /// The sources configured for `asset`.
    pub fn sources(env: Env, asset: Asset) -> Vec<Source> {
        storage::sources(&env, &asset)
            .unwrap_or_else(|| panic_with_error!(&env, Error::UnknownAsset))
    }

    pub fn config(env: Env) -> Config {
        storage::config(&env)
    }

    pub fn baseline(env: Env, asset: Asset) -> Option<PriceData> {
        storage::baseline(&env, &asset)
    }

    pub fn admin(env: Env) -> Address {
        storage::admin(&env)
    }

    pub fn timelock(env: Env) -> u64 {
        storage::timelock(&env)
    }

    pub fn pending(env: Env) -> Option<Pending> {
        storage::pending(&env)
    }

    // ---------------------------------------------------------------
    // Baseline
    // ---------------------------------------------------------------

    /// Store the current agreed price as the baseline for `asset`. Anyone
    /// may call this, at most once per `resolution` seconds per asset.
    ///
    /// Every configured source must be fresh and agree. A majority is enough
    /// to price an asset within `max_jump_bps` of the baseline, but not to
    /// move the baseline itself, so sources pushed together can't walk it up
    /// while one honest source disagrees or is missing.
    ///
    /// While the previous baseline is fresh, the new one may move at most
    /// `max_jump_bps` from it. A baseline older than `baseline_max_age` is
    /// replaced outright.
    pub fn checkpoint(env: Env, asset: Asset) -> PriceData {
        storage::bump_instance(&env);
        let now = env.ledger().timestamp();
        let config = storage::config(&env);
        let previous = storage::baseline(&env, &asset);
        if let Some(prev) = &previous {
            if now.saturating_sub(prev.timestamp) < storage::resolution(&env) as u64 {
                panic_with_error!(&env, Error::BaselineTooRecent);
            }
        }
        let report = guard::evaluate(&env, &asset, false);
        if report.verdict == Verdict::UnknownAsset {
            panic_with_error!(&env, Error::UnknownAsset);
        }
        if report.verdict != Verdict::Accepted {
            panic_with_error!(&env, Error::PriceUnavailable);
        }
        if !guard::unanimous(&report) {
            panic_with_error!(&env, Error::NotUnanimous);
        }
        let mut price = report.price;
        if let Some(prev) = previous {
            let fresh = now.saturating_sub(prev.timestamp) <= config.baseline_max_age;
            if fresh && config.max_jump_bps > 0 {
                price = clamp_to(price, prev.price, config.max_jump_bps);
            }
        }
        let data = PriceData {
            price,
            timestamp: now,
        };
        storage::set_baseline(&env, &asset, &data);
        BaselineStored { asset, price }.publish(&env);
        data
    }

    // ---------------------------------------------------------------
    // Administration
    // ---------------------------------------------------------------

    /// Start guarding a new asset. Takes effect at once, because no pool can
    /// be relying on an asset Parallax did not price before. Changing an
    /// existing asset's sources goes through the timelock.
    pub fn add_asset(env: Env, asset: Asset, sources: Vec<Source>) {
        storage::admin(&env).require_auth();
        if storage::sources(&env, &asset).is_some() {
            panic_with_error!(&env, Error::AssetExists);
        }
        let mut assets = storage::assets(&env);
        if assets.len() >= MAX_ASSETS {
            panic_with_error!(&env, Error::TooManyAssets);
        }
        check_sources(&env, &sources, &storage::config(&env));
        assets.push_back(asset.clone());
        storage::set_assets(&env, &assets);
        storage::set_sources(&env, &asset, &sources);
        storage::bump_instance(&env);
        AssetAdded {
            asset,
            sources: sources.len(),
        }
        .publish(&env);
    }

    /// Propose a change. It can be executed by anyone once the timelock has
    /// passed, and cancelled by the admin until then. One at a time.
    pub fn propose(env: Env, change: Change) -> u64 {
        storage::admin(&env).require_auth();
        if storage::pending(&env).is_some() {
            panic_with_error!(&env, Error::ChangePending);
        }
        check_change(&env, &change);
        let eta = env
            .ledger()
            .timestamp()
            .saturating_add(storage::timelock(&env));
        storage::set_pending(&env, &types::Pending { change, eta });
        storage::bump_instance(&env);
        ChangeProposed { eta }.publish(&env);
        eta
    }

    /// Apply the pending change once its time has come. Anyone may call it.
    pub fn execute(env: Env) {
        let pending = storage::pending(&env)
            .unwrap_or_else(|| panic_with_error!(&env, Error::NothingPending));
        let now = env.ledger().timestamp();
        if now < pending.eta {
            panic_with_error!(&env, Error::TooEarly);
        }
        // Re-check: other state (such as the asset list) may have changed.
        check_change(&env, &pending.change);
        match pending.change {
            Change::Config(config) => storage::set_config(&env, &config),
            Change::Sources(asset, sources) => {
                storage::set_sources(&env, &asset, &sources);
                // The old baseline came from the old sources.
                storage::remove_baseline(&env, &asset);
            }
            Change::RemoveAsset(asset) => {
                storage::remove_sources(&env, &asset);
                let mut assets = storage::assets(&env);
                if let Some(i) = assets.first_index_of(&asset) {
                    assets.remove(i);
                }
                storage::set_assets(&env, &assets);
            }
            Change::Admin(admin) => storage::set_admin(&env, &admin),
            Change::Timelock(seconds) => storage::set_timelock(&env, seconds),
        }
        storage::clear_pending(&env);
        storage::bump_instance(&env);
        ChangeExecuted { at: now }.publish(&env);
    }

    /// Drop the pending change.
    pub fn cancel(env: Env) {
        storage::admin(&env).require_auth();
        if storage::pending(&env).is_none() {
            panic_with_error!(&env, Error::NothingPending);
        }
        storage::clear_pending(&env);
        ChangeCancelled {
            at: env.ledger().timestamp(),
        }
        .publish(&env);
    }
}

// -------------------------------------------------------------------
// Validation
// -------------------------------------------------------------------

fn check_config(env: &Env, config: &Config) {
    let ok = config.max_age > 0
        && config.max_age <= feeds::MAX_SOURCE_AGE
        && config.max_spread_bps > 0
        && config.max_spread_bps <= 5_000
        && config.min_quorum >= 2
        && config.min_quorum as usize <= MAX_SOURCES
        && (config.max_jump_bps == 0 || config.baseline_max_age > 0);
    if !ok {
        panic_with_error!(env, Error::InvalidConfig);
    }
}

fn check_sources(env: &Env, sources: &Vec<Source>, config: &Config) {
    let n = sources.len();
    if n < config.min_quorum || n as usize > MAX_SOURCES {
        panic_with_error!(env, Error::InvalidSources);
    }
    for i in 0..n {
        let source = sources.get_unchecked(i);
        for j in (i + 1)..n {
            let other = sources.get_unchecked(j);
            if other.label == source.label || other.feed == source.feed {
                panic_with_error!(env, Error::InvalidSources);
            }
        }
        if !feeds::validate(env, &source) {
            panic_with_error!(env, Error::InvalidSources);
        }
    }
}

fn check_change(env: &Env, change: &Change) {
    match change {
        Change::Config(config) => {
            check_config(env, config);
            // Every guarded asset must still be able to reach the quorum.
            for asset in storage::assets(env).iter() {
                if let Some(sources) = storage::sources(env, &asset) {
                    if sources.len() < config.min_quorum {
                        panic_with_error!(env, Error::InvalidConfig);
                    }
                }
            }
        }
        Change::Sources(asset, sources) => {
            if storage::sources(env, asset).is_none() {
                panic_with_error!(env, Error::UnknownAsset);
            }
            check_sources(env, sources, &storage::config(env));
        }
        Change::RemoveAsset(asset) => {
            if storage::sources(env, asset).is_none() {
                panic_with_error!(env, Error::UnknownAsset);
            }
        }
        Change::Admin(_) => {}
        Change::Timelock(seconds) => {
            if *seconds > MAX_TIMELOCK {
                panic_with_error!(env, Error::InvalidParams);
            }
        }
    }
}
