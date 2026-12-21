//! Tests for Parallax.
//!
//! Three source shapes are exercised, matching the real oracles Parallax is
//! built for: a SEP-40 oracle at 14 decimals (as Reflector publishes), a
//! RedStone-style adapter at 8 decimals with millisecond timestamps, and a
//! Chainlink-style proxy that returns an `I256` at the requested decimals.
//! The mocks below copy each provider's published interface.

extern crate std;

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short,
    testutils::{Address as _, Events as _, Ledger},
    token, vec, Address, BytesN, Env, Event, String, Symbol, Vec, I256, U256,
};

use crate::events::{OutlierDropped, Refused};
use crate::feeds::{ChainlinkRound, ProxyReadError, RedStonePriceData};
use crate::{
    Asset, Change, Config, Error, Feed, OutlierPolicy, Parallax, ParallaxClient, PriceData,
    ReadStatus, Source, Verdict,
};

use mock_oracle::{Asset as MockAsset, MockOracle, MockOracleClient};

// ---------------------------------------------------------------------
// Chainlink-shaped proxy
// ---------------------------------------------------------------------

#[contracttype]
#[derive(Clone)]
enum ClKey {
    Answer(BytesN<32>),
}

#[contracttype]
#[derive(Clone)]
struct ClAnswer {
    /// Price at 18 decimals.
    price: i128,
    timestamp: u64,
}

#[contract]
struct MockChainlink;

#[contractimpl]
impl MockChainlink {
    pub fn set(env: Env, data_id: BytesN<32>, price_18: i128, timestamp: u64) {
        env.storage().instance().set(
            &ClKey::Answer(data_id),
            &ClAnswer {
                price: price_18,
                timestamp,
            },
        );
    }

    pub fn latest_round(
        env: Env,
        data_id: BytesN<32>,
        decimals: u32,
    ) -> Result<ChainlinkRound, ProxyReadError> {
        if decimals > 18 {
            return Err(ProxyReadError::InvalidDecimals);
        }
        let a: ClAnswer = env
            .storage()
            .instance()
            .get(&ClKey::Answer(data_id))
            .ok_or(ProxyReadError::NoDataPresent)?;
        let scaled = a.price / 10i128.pow(18 - decimals);
        if scaled == 0 && a.price != 0 {
            return Err(ProxyReadError::RoundsToZero);
        }
        Ok(ChainlinkRound {
            answer: I256::from_i128(&env, scaled),
            round_id: 1,
            timestamp: a.timestamp,
        })
    }
}

// ---------------------------------------------------------------------
// RedStone-shaped adapter
// ---------------------------------------------------------------------

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
enum RsError {
    MissingFeed = 1000,
}

#[contracttype]
#[derive(Clone)]
enum RsKey {
    Feed(String),
}

#[contract]
struct MockRedStone;

#[contractimpl]
impl MockRedStone {
    /// `price_8` at 8 decimals, `timestamp_ms` in milliseconds.
    pub fn set(env: Env, feed_id: String, price_8: u128, timestamp_ms: u64) {
        let data = RedStonePriceData {
            price: U256::from_u128(&env, price_8),
            package_timestamp: timestamp_ms,
            write_timestamp: timestamp_ms,
        };
        env.storage().instance().set(&RsKey::Feed(feed_id), &data);
    }

    pub fn read_price_data_for_feed(
        env: Env,
        feed_id: String,
    ) -> Result<RedStonePriceData, RsError> {
        env.storage()
            .instance()
            .get(&RsKey::Feed(feed_id))
            .ok_or(RsError::MissingFeed)
    }
}

// ---------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------

/// Parallax publishes 7 decimals, like most Blend pool oracles.
const DEC: u32 = 7;
const ONE: i128 = 10_000_000; // 1.0 at 7 decimals
const REFLECTOR_DEC: u32 = 14;
const CHAINLINK_DEC: u32 = 18;
/// 22 Feb 2026, 12:00 UTC: the day of the YieldBlox incident.
const T0: u64 = 1_771_761_600;
const TIMELOCK: u64 = 86_400;

fn config() -> Config {
    Config {
        max_age: 600,
        max_spread_bps: 200,
        min_quorum: 2,
        outlier_policy: OutlierPolicy::Drop,
        max_jump_bps: 2_000,
        baseline_max_age: 86_400,
    }
}

struct Fixture<'a> {
    env: Env,
    admin: Address,
    px: ParallaxClient<'a>,
    reflector: MockOracleClient<'a>,
    chainlink: MockChainlinkClient<'a>,
    redstone: MockRedStoneClient<'a>,
}

impl<'a> Fixture<'a> {
    fn new() -> Self {
        Self::with_config(config())
    }

    fn with_config(cfg: Config) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(T0);
        let admin = Address::generate(&env);
        let usd = Asset::Other(symbol_short!("USD"));
        let px_id = env.register(Parallax, (admin.clone(), usd, DEC, 300u32, TIMELOCK, cfg));
        let refl_id = env.register(
            MockOracle,
            (
                admin.clone(),
                MockAsset::Other(symbol_short!("USD")),
                REFLECTOR_DEC,
                300u32,
            ),
        );
        let cl_id = env.register(MockChainlink, ());
        let rs_id = env.register(MockRedStone, ());
        Fixture {
            px: ParallaxClient::new(&env, &px_id),
            reflector: MockOracleClient::new(&env, &refl_id),
            chainlink: MockChainlinkClient::new(&env, &cl_id),
            redstone: MockRedStoneClient::new(&env, &rs_id),
            admin,
            env,
        }
    }

    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    fn advance(&self, seconds: u64) {
        let now = self.now();
        self.env.ledger().set_timestamp(now + seconds);
    }

    fn data_id(&self, tag: u8) -> BytesN<32> {
        let mut b = [0u8; 32];
        b[0] = tag;
        BytesN::from_array(&self.env, &b)
    }

    /// The three standard sources for a ticker, one per oracle family.
    fn sources(&self, ticker: &str, tag: u8) -> Vec<Source> {
        vec![
            &self.env,
            Source {
                label: symbol_short!("reflector"),
                feed: Feed::Sep40(
                    self.reflector.address.clone(),
                    Asset::Other(Symbol::new(&self.env, ticker)),
                ),
                decimals: REFLECTOR_DEC,
                max_age: 0,
            },
            Source {
                label: symbol_short!("redstone"),
                feed: Feed::RedStone(
                    self.redstone.address.clone(),
                    String::from_str(&self.env, ticker),
                ),
                decimals: 8,
                max_age: 0,
            },
            Source {
                label: symbol_short!("chainlink"),
                feed: Feed::Chainlink(self.chainlink.address.clone(), self.data_id(tag)),
                decimals: CHAINLINK_DEC,
                max_age: 0,
            },
        ]
    }

    /// Set each source's price, given in millionths of a dollar so the
    /// numbers stay readable (1_060_000 = $1.06), at the given ages.
    fn set_prices(&self, ticker: &str, tag: u8, micros: [i128; 3], ages: [u64; 3]) {
        let now = self.now();
        let t = |i: usize| now - ages[i];
        self.reflector.set_price(
            &MockAsset::Other(Symbol::new(&self.env, ticker)),
            &(micros[0] * 100_000_000), // 6 -> 14 decimals
            &t(0),
        );
        self.redstone.set(
            &String::from_str(&self.env, ticker),
            &((micros[1] * 100) as u128),
            &(t(1) * 1000),
        );
        self.chainlink
            .set(&self.data_id(tag), &(micros[2] * 1_000_000_000_000), &t(2));
    }

    fn add(&self, ticker: &str, tag: u8) -> Asset {
        let asset = Asset::Other(Symbol::new(&self.env, ticker));
        self.px.add_asset(&asset, &self.sources(ticker, tag));
        asset
    }

    /// Guard `ticker` and store `micros` as its baseline, all sources agreeing.
    fn add_with_baseline(&self, ticker: &str, tag: u8, micros: i128) -> Asset {
        let asset = self.add(ticker, tag);
        self.set_prices(ticker, tag, [micros; 3], [5, 5, 5]);
        self.px.checkpoint(&asset);
        asset
    }

    fn emitted<E: Event>(&self, event: E) -> bool {
        let xdr = event.to_xdr(&self.env, &self.px.address);
        self.env
            .events()
            .all()
            .filter_by_contract(&self.px.address)
            .events()
            .contains(&xdr)
    }
}

/// Dollars in millionths -> Parallax's 7 decimals.
fn px(micros: i128) -> i128 {
    micros * 10
}

// ---------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------

#[test]
fn median_of_three_with_mixed_decimals() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    f.set_prices("XLM", 1, [120_000, 121_000, 119_500], [10, 20, 30]);
    let p = f.px.lastprice(&xlm).unwrap();
    assert_eq!(p.price, px(120_000));
    // The oldest timestamp among the sources used.
    assert_eq!(p.timestamp, T0 - 30);

    let r = f.px.check(&xlm);
    assert_eq!(r.verdict, Verdict::Accepted);
    assert_eq!(r.sources_used, 3);
    assert_eq!(r.outliers, 0);
    assert_eq!(r.readings.len(), 3);
    for reading in r.readings.iter() {
        assert_eq!(reading.status, ReadStatus::Agrees);
    }
    // Every source is normalised to 7 decimals.
    assert_eq!(r.readings.get(0).unwrap().price, px(120_000));
    assert_eq!(r.readings.get(1).unwrap().price, px(121_000));
    assert_eq!(r.readings.get(2).unwrap().price, px(119_500));
}

#[test]
fn even_count_uses_midpoint() {
    let f = Fixture::new();
    let xlm = f.add_with_baseline("XLM", 1, 100_000);
    // Chainlink's answer is stale: two sources remain.
    f.chainlink
        .set(&f.data_id(1), &(100_000 * 1_000_000_000_000), &(T0 - 3_600));
    f.reflector.set_price(
        &MockAsset::Other(Symbol::new(&f.env, "XLM")),
        &(100_000 * 100_000_000),
        &T0,
    );
    f.redstone.set(
        &String::from_str(&f.env, "XLM"),
        &(101_000 * 100),
        &(T0 * 1000),
    );
    assert_eq!(f.px.lastprice(&xlm).unwrap().price, px(100_500));
}

#[test]
fn ignores_a_stale_source_when_quorum_remains() {
    let f = Fixture::new();
    let xlm = f.add_with_baseline("XLM", 1, 120_000);
    // Reflector last updated 20 minutes ago; max_age is 10 minutes.
    f.set_prices("XLM", 1, [90_000, 120_000, 121_000], [1_200, 5, 5]);
    let r = f.px.check(&xlm);
    assert_eq!(r.verdict, Verdict::Accepted);
    assert_eq!(r.readings.get(0).unwrap().status, ReadStatus::Stale);
    assert_eq!(r.sources_used, 2);
    assert_eq!(r.price, px(120_500));
}

#[test]
fn each_source_can_have_its_own_staleness_limit() {
    let f = Fixture::new();
    let asset = Asset::Other(Symbol::new(&f.env, "XLM"));
    let mut sources = f.sources("XLM", 1);
    // Push oracles that only write on a heartbeat: RedStone every 6 hours,
    // Chainlink every 24 hours. Reflector keeps the guard's 10 minutes.
    let mut redstone = sources.get(1).unwrap();
    redstone.max_age = 6 * 3_600 + 600;
    sources.set(1, redstone);
    let mut chainlink = sources.get(2).unwrap();
    chainlink.max_age = 24 * 3_600;
    sources.set(2, chainlink);
    f.px.add_asset(&asset, &sources);

    // RedStone 2 hours old and Chainlink 5 hours old are still fresh.
    f.set_prices("XLM", 1, [120_000, 120_100, 119_900], [60, 7_200, 18_000]);
    let r = f.px.check(&asset);
    assert_eq!(r.verdict, Verdict::Accepted);
    assert_eq!(r.sources_used, 3);
    assert_eq!(r.price, px(120_000));

    // Reflector 20 minutes old is stale under the guard's own limit, and
    // RedStone 7 hours old is past its heartbeat: only Chainlink is left.
    f.set_prices(
        "XLM",
        1,
        [120_000, 120_100, 119_900],
        [1_200, 25_200, 18_000],
    );
    let r = f.px.check(&asset);
    assert_eq!(r.verdict, Verdict::NoQuorum);
    assert_eq!(r.readings.get(0).unwrap().status, ReadStatus::Stale);
    assert_eq!(r.readings.get(1).unwrap().status, ReadStatus::Stale);
    assert_eq!(r.readings.get(2).unwrap().status, ReadStatus::Agrees);
}

#[test]
fn refuses_without_quorum() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    f.set_prices("XLM", 1, [120_000, 120_000, 120_000], [5, 1_200, 1_300]);
    assert_eq!(f.px.lastprice(&xlm), None);
    assert!(f.emitted(Refused {
        asset: xlm.clone(),
        verdict: Verdict::NoQuorum,
        fresh: 1
    }));
    assert_eq!(f.px.check(&xlm).verdict, Verdict::NoQuorum);
}

#[test]
fn drops_one_poisoned_source() {
    let f = Fixture::new();
    let xlm = f.add_with_baseline("XLM", 1, 120_000);
    f.set_prices("XLM", 1, [12_000_000, 120_000, 120_400], [5, 5, 5]);
    let p = f.px.lastprice(&xlm).unwrap();
    assert_eq!(p.price, px(120_200));
    let r = f.px.check(&xlm);
    assert_eq!(r.outliers, 1);
    assert_eq!(r.readings.get(0).unwrap().status, ReadStatus::Outlier);
    let dev = r.readings.get(0).unwrap().deviation_bps;
    assert!(dev > 900_000);
    // lastprice emitted an event for the dropped source.
    f.px.lastprice(&xlm);
    assert!(f.emitted(OutlierDropped {
        asset: xlm,
        label: symbol_short!("reflector"),
        deviation_bps: dev
    }));
}

#[test]
fn refuse_policy_refuses_on_any_outlier() {
    let mut cfg = config();
    cfg.outlier_policy = OutlierPolicy::Refuse;
    let f = Fixture::with_config(cfg);
    let xlm = f.add("XLM", 1);
    f.set_prices("XLM", 1, [12_000_000, 120_000, 120_400], [5, 5, 5]);
    assert_eq!(f.px.lastprice(&xlm), None);
    assert_eq!(f.px.check(&xlm).verdict, Verdict::Disagreement);
    // With all three in line it answers.
    f.set_prices("XLM", 1, [120_100, 120_000, 120_400], [5, 5, 5]);
    assert_eq!(f.px.lastprice(&xlm).unwrap().price, px(120_100));
}

#[test]
fn refuses_when_no_two_agree() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    f.set_prices("XLM", 1, [100_000, 150_000, 200_000], [5, 5, 5]);
    assert_eq!(f.px.lastprice(&xlm), None);
    let r = f.px.check(&xlm);
    assert_eq!(r.verdict, Verdict::Disagreement);
    assert_eq!(r.price, 0);
}

#[test]
fn zero_and_negative_prices_are_invalid() {
    let f = Fixture::new();
    let xlm = f.add_with_baseline("XLM", 1, 120_000);
    f.set_prices("XLM", 1, [0, 120_000, 120_000], [5, 5, 5]);
    let r = f.px.check(&xlm);
    assert_eq!(r.readings.get(0).unwrap().status, ReadStatus::Invalid);
    assert_eq!(r.verdict, Verdict::Accepted);

    f.reflector
        .set_price(&MockAsset::Other(Symbol::new(&f.env, "XLM")), &-5, &T0);
    f.chainlink.set(&f.data_id(1), &-1, &T0);
    assert_eq!(f.px.lastprice(&xlm), None);
    assert_eq!(f.px.check(&xlm).verdict, Verdict::NoQuorum);
}

#[test]
fn future_timestamps_are_invalid() {
    let f = Fixture::new();
    let xlm = f.add_with_baseline("XLM", 1, 120_000);
    f.set_prices("XLM", 1, [120_000, 120_000, 120_000], [5, 5, 5]);
    f.reflector.set_price(
        &MockAsset::Other(Symbol::new(&f.env, "XLM")),
        &(120_000 * 100_000_000),
        &(T0 + 3_600),
    );
    let r = f.px.check(&xlm);
    assert_eq!(r.readings.get(0).unwrap().status, ReadStatus::Invalid);
    assert_eq!(r.sources_used, 2);
    // A small clock skew is tolerated.
    f.reflector.set_price(
        &MockAsset::Other(Symbol::new(&f.env, "XLM")),
        &(120_000 * 100_000_000),
        &(T0 + 30),
    );
    assert_eq!(f.px.check(&xlm).sources_used, 3);
}

#[test]
fn a_failing_source_never_breaks_the_read() {
    let f = Fixture::new();
    let xlm = f.add_with_baseline("XLM", 1, 120_000);
    f.set_prices("XLM", 1, [120_000, 120_000, 121_000], [5, 5, 5]);
    f.reflector.set_offline(&true);
    let r = f.px.check(&xlm);
    assert_eq!(r.readings.get(0).unwrap().status, ReadStatus::Unavailable);
    assert_eq!(r.verdict, Verdict::Accepted);
    assert_eq!(r.price, px(120_500));
}

#[test]
fn missing_feeds_are_unavailable() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    let r = f.px.check(&xlm);
    assert_eq!(r.verdict, Verdict::NoQuorum);
    for reading in r.readings.iter() {
        assert_eq!(reading.status, ReadStatus::Unavailable);
    }
}

#[test]
fn unknown_asset_gives_no_price() {
    let f = Fixture::new();
    let doge = Asset::Other(symbol_short!("DOGE"));
    assert_eq!(f.px.lastprice(&doge), None);
    assert_eq!(f.px.check(&doge).verdict, Verdict::UnknownAsset);
    assert_eq!(
        f.px.try_sources(&doge).unwrap_err().unwrap(),
        Error::UnknownAsset.into()
    );
}

#[test]
fn huge_prices_do_not_overflow() {
    let f = Fixture::new();
    let xlm = f.add_with_baseline("XLM", 1, 120_000);
    // An 18-decimal answer near i128::MAX cannot be rescaled safely; the
    // proxy mock divides first, so push the RedStone feed to U256 instead.
    f.set_prices("XLM", 1, [120_000, 120_000, 120_000], [5, 5, 5]);
    f.redstone
        .set(&String::from_str(&f.env, "XLM"), &u128::MAX, &(T0 * 1000));
    let r = f.px.check(&xlm);
    assert_ne!(r.readings.get(1).unwrap().status, ReadStatus::Agrees);
    assert_eq!(r.verdict, Verdict::Accepted);
}

// ---------------------------------------------------------------------
// Baseline
// ---------------------------------------------------------------------

#[test]
fn checkpoint_is_rate_limited() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    f.set_prices("XLM", 1, [120_000, 120_000, 120_000], [5, 5, 5]);
    let b = f.px.checkpoint(&xlm);
    assert_eq!(
        b,
        PriceData {
            price: px(120_000),
            timestamp: T0
        }
    );
    assert_eq!(
        f.px.try_checkpoint(&xlm).unwrap_err().unwrap(),
        Error::BaselineTooRecent.into()
    );
    f.advance(300);
    f.set_prices("XLM", 1, [121_000, 121_000, 121_000], [5, 5, 5]);
    assert_eq!(f.px.checkpoint(&xlm).price, px(121_000));
    // price(asset, ts) answers for the checkpoint's own timestamp.
    assert_eq!(f.px.price(&xlm, &(T0 + 300)).unwrap().price, px(121_000));
    assert_eq!(f.px.price(&xlm, &T0), None);
}

#[test]
fn checkpoint_needs_an_agreed_price() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    assert_eq!(
        f.px.try_checkpoint(&xlm).unwrap_err().unwrap(),
        Error::PriceUnavailable.into()
    );
    let doge = Asset::Other(symbol_short!("DOGE"));
    assert_eq!(
        f.px.try_checkpoint(&doge).unwrap_err().unwrap(),
        Error::UnknownAsset.into()
    );
}

#[test]
fn baseline_refuses_a_coordinated_jump() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    f.set_prices("XLM", 1, [100_000, 100_000, 100_000], [5, 5, 5]);
    f.px.checkpoint(&xlm);
    // Two of three sources are pushed up 50% together.
    f.advance(60);
    f.set_prices("XLM", 1, [150_000, 150_000, 100_000], [5, 5, 5]);
    assert_eq!(f.px.lastprice(&xlm), None);
    let r = f.px.check(&xlm);
    assert_eq!(r.verdict, Verdict::BaselineJump);
    assert_eq!(r.baseline, px(100_000));
    f.px.lastprice(&xlm);
    assert!(f.emitted(Refused {
        asset: xlm.clone(),
        verdict: Verdict::BaselineJump,
        fresh: 3
    }));
    // A move within the limit is fine.
    f.set_prices("XLM", 1, [110_000, 110_000, 110_000], [5, 5, 5]);
    assert_eq!(f.px.lastprice(&xlm).unwrap().price, px(110_000));
}

#[test]
fn checkpoint_walks_the_baseline_slowly() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    f.set_prices("XLM", 1, [100_000, 100_000, 100_000], [5, 5, 5]);
    f.px.checkpoint(&xlm);
    // A real 50% move: the baseline follows at most 20% per window.
    f.advance(300);
    f.set_prices("XLM", 1, [150_000, 150_000, 150_000], [5, 5, 5]);
    assert_eq!(f.px.checkpoint(&xlm).price, px(120_000));
    f.advance(300);
    f.set_prices("XLM", 1, [150_000, 150_000, 150_000], [5, 5, 5]);
    assert_eq!(f.px.checkpoint(&xlm).price, px(144_000));
    // Now within 20% of the baseline: answered again.
    assert_eq!(f.px.lastprice(&xlm).unwrap().price, px(150_000));
}

#[test]
fn a_majority_cannot_move_the_baseline() {
    let f = Fixture::new();
    let xlm = f.add_with_baseline("XLM", 1, 100_000);
    f.advance(300);
    // Two of three sources agree on +10%: close enough to the baseline to
    // price the asset, but not enough votes to change what is remembered.
    f.set_prices("XLM", 1, [110_000, 110_000, 100_000], [5, 5, 5]);
    assert_eq!(f.px.lastprice(&xlm).unwrap().price, px(110_000));
    assert_eq!(
        f.px.try_checkpoint(&xlm).unwrap_err().unwrap(),
        Error::NotUnanimous.into()
    );
    // A source that is missing counts as not agreeing.
    f.set_prices("XLM", 1, [110_000, 110_000, 110_000], [5, 5, 1_200]);
    assert_eq!(
        f.px.try_checkpoint(&xlm).unwrap_err().unwrap(),
        Error::NotUnanimous.into()
    );
    assert_eq!(f.px.baseline(&xlm).unwrap().price, px(100_000));
    // Once every source agrees, it moves.
    f.set_prices("XLM", 1, [110_000, 110_000, 110_000], [5, 5, 5]);
    assert_eq!(f.px.checkpoint(&xlm).price, px(110_000));
}

#[test]
fn a_disputed_baseline_never_expires() {
    let f = Fixture::new();
    let xlm = f.add_with_baseline("XLM", 1, 100_000);
    // A month later the baseline is long past `baseline_max_age`, but one
    // source still dissents, so the last agreed price still binds.
    f.advance(30 * 86_400);
    f.set_prices("XLM", 1, [10_000_000, 10_000_000, 100_000], [5, 5, 5]);
    assert_eq!(f.px.lastprice(&xlm), None);
    let r = f.px.check(&xlm);
    assert_eq!(r.verdict, Verdict::BaselineJump);
    assert_eq!(r.baseline, px(100_000));
    // The honest price, with the liar outvoted, is still answered.
    f.set_prices("XLM", 1, [10_000_000, 101_000, 100_000], [5, 5, 5]);
    assert_eq!(f.px.lastprice(&xlm).unwrap().price, px(100_500));
}

#[test]
fn without_a_baseline_every_source_must_agree() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    f.set_prices("XLM", 1, [10_000_000, 10_000_000, 100_000], [5, 5, 5]);
    assert_eq!(f.px.lastprice(&xlm), None);
    assert!(f.emitted(Refused {
        asset: xlm.clone(),
        verdict: Verdict::NoBaseline,
        fresh: 3
    }));
    assert_eq!(f.px.check(&xlm).verdict, Verdict::NoBaseline);
    f.set_prices("XLM", 1, [100_000, 100_500, 100_000], [5, 5, 5]);
    assert_eq!(f.px.lastprice(&xlm).unwrap().price, px(100_000));
}

#[test]
fn stale_baseline_is_ignored_and_reset() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    f.set_prices("XLM", 1, [100_000, 100_000, 100_000], [5, 5, 5]);
    f.px.checkpoint(&xlm);
    f.advance(2 * 86_400);
    f.set_prices("XLM", 1, [300_000, 300_000, 300_000], [5, 5, 5]);
    // The baseline is two days old, so it is not used.
    assert_eq!(f.px.lastprice(&xlm).unwrap().price, px(300_000));
    // And the next checkpoint replaces it outright.
    assert_eq!(f.px.checkpoint(&xlm).price, px(300_000));
}

#[test]
fn baseline_check_can_be_turned_off() {
    let mut cfg = config();
    cfg.max_jump_bps = 0;
    let f = Fixture::with_config(cfg);
    let xlm = f.add("XLM", 1);
    f.set_prices("XLM", 1, [100_000, 100_000, 100_000], [5, 5, 5]);
    f.px.checkpoint(&xlm);
    f.advance(300);
    f.set_prices("XLM", 1, [500_000, 500_000, 500_000], [5, 5, 5]);
    assert_eq!(f.px.lastprice(&xlm).unwrap().price, px(500_000));
    assert_eq!(f.px.checkpoint(&xlm).price, px(500_000));
}

// ---------------------------------------------------------------------
// SEP-40 surface
// ---------------------------------------------------------------------

#[test]
fn speaks_sep40() {
    let f = Fixture::new();
    assert_eq!(f.px.base(), Asset::Other(symbol_short!("USD")));
    assert_eq!(f.px.decimals(), DEC);
    assert_eq!(f.px.resolution(), 300);
    assert_eq!(f.px.assets().len(), 0);
    let xlm = f.add("XLM", 1);
    let btc = f.add("BTC", 2);
    assert_eq!(f.px.assets(), vec![&f.env, xlm.clone(), btc]);
    f.set_prices("XLM", 1, [120_000, 120_000, 120_000], [5, 5, 5]);
    let list = f.px.prices(&xlm, &5).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list.get(0).unwrap().price, px(120_000));
    assert_eq!(f.px.prices(&xlm, &0), None);
}

#[test]
fn stellar_assets_work_like_blend_calls_them() {
    let f = Fixture::new();
    let token = Address::generate(&f.env);
    let asset = Asset::Stellar(token.clone());
    let sources = vec![
        &f.env,
        Source {
            label: symbol_short!("reflector"),
            feed: Feed::Sep40(f.reflector.address.clone(), Asset::Stellar(token.clone())),
            decimals: REFLECTOR_DEC,
            max_age: 0,
        },
        Source {
            label: symbol_short!("redstone"),
            feed: Feed::RedStone(f.redstone.address.clone(), String::from_str(&f.env, "TKN")),
            decimals: 8,
            max_age: 0,
        },
    ];
    f.px.add_asset(&asset, &sources);
    f.reflector.set_price(
        &MockAsset::Stellar(token.clone()),
        &(2 * 100_000_000_000_000),
        &T0,
    );
    f.redstone.set(
        &String::from_str(&f.env, "TKN"),
        &(2 * 100_000_000),
        &(T0 * 1000),
    );
    assert_eq!(f.px.lastprice(&asset).unwrap().price, 2 * ONE);
}

// ---------------------------------------------------------------------
// Administration
// ---------------------------------------------------------------------

#[test]
fn constructor_rejects_bad_settings() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let usd = Asset::Other(symbol_short!("USD"));
    let mut cfg = config();
    cfg.min_quorum = 1;
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        env.register(
            Parallax,
            (
                admin.clone(),
                usd.clone(),
                DEC,
                300u32,
                TIMELOCK,
                cfg.clone(),
            ),
        );
    }));
    assert!(r.is_err());
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        env.register(
            Parallax,
            (
                admin.clone(),
                usd.clone(),
                19u32,
                300u32,
                TIMELOCK,
                config(),
            ),
        );
    }));
    assert!(r.is_err());
}

#[test]
fn add_asset_needs_the_admin() {
    let f = Fixture::new();
    let xlm = Asset::Other(symbol_short!("XLM"));
    f.env.set_auths(&[]);
    assert!(f.px.try_add_asset(&xlm, &f.sources("XLM", 1)).is_err());
    f.env.mock_all_auths();
    f.px.add_asset(&xlm, &f.sources("XLM", 1));
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, f.admin);
}

#[test]
fn add_asset_validates_sources() {
    let f = Fixture::new();
    let xlm = Asset::Other(symbol_short!("XLM"));
    let err = |r: Result<Result<(), _>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>| {
        r.unwrap_err().unwrap()
    };

    // Too few.
    let mut one = f.sources("XLM", 1);
    one.pop_back();
    one.pop_back();
    assert_eq!(
        err(f.px.try_add_asset(&xlm, &one)),
        Error::InvalidSources.into()
    );

    // Staleness limit longer than the 24 hours Blend accepts.
    let mut slow = f.sources("XLM", 1);
    let mut s0 = slow.get(1).unwrap();
    s0.max_age = 24 * 3_600 + 1;
    slow.set(1, s0);
    assert_eq!(
        err(f.px.try_add_asset(&xlm, &slow)),
        Error::InvalidSources.into()
    );

    // Duplicate label.
    let mut dup = f.sources("XLM", 1);
    let mut s = dup.get(1).unwrap();
    s.label = symbol_short!("reflector");
    dup.set(1, s);
    assert_eq!(
        err(f.px.try_add_asset(&xlm, &dup)),
        Error::InvalidSources.into()
    );

    // SEP-40 decimals that do not match the oracle's own.
    let mut wrong = f.sources("XLM", 1);
    let mut s = wrong.get(0).unwrap();
    s.decimals = 7;
    wrong.set(0, s);
    assert_eq!(
        err(f.px.try_add_asset(&xlm, &wrong)),
        Error::InvalidSources.into()
    );

    // RedStone is always 8 decimals.
    let mut wrong = f.sources("XLM", 1);
    let mut s = wrong.get(1).unwrap();
    s.decimals = 18;
    wrong.set(1, s);
    assert_eq!(
        err(f.px.try_add_asset(&xlm, &wrong)),
        Error::InvalidSources.into()
    );

    // More decimals than Parallax handles.
    let mut wrong = f.sources("XLM", 1);
    let mut s = wrong.get(2).unwrap();
    s.decimals = 19;
    wrong.set(2, s);
    assert_eq!(
        err(f.px.try_add_asset(&xlm, &wrong)),
        Error::InvalidSources.into()
    );

    // Fine, then a second add of the same asset is refused.
    f.px.add_asset(&xlm, &f.sources("XLM", 1));
    assert_eq!(
        err(f.px.try_add_asset(&xlm, &f.sources("XLM", 1))),
        Error::AssetExists.into()
    );
}

#[test]
fn changes_wait_for_the_timelock() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    let mut cfg = config();
    cfg.max_spread_bps = 100;
    let eta = f.px.propose(&Change::Config(cfg.clone()));
    assert_eq!(eta, T0 + TIMELOCK);
    assert_eq!(f.px.pending().unwrap().eta, eta);
    // Only one change at a time.
    assert_eq!(
        f.px.try_propose(&Change::Timelock(10))
            .unwrap_err()
            .unwrap(),
        Error::ChangePending.into()
    );
    // Not yet.
    f.advance(TIMELOCK - 1);
    assert_eq!(
        f.px.try_execute().unwrap_err().unwrap(),
        Error::TooEarly.into()
    );
    assert_eq!(f.px.config().max_spread_bps, 200);
    // Now. Anyone may execute.
    f.advance(1);
    f.env.set_auths(&[]);
    f.px.execute();
    assert_eq!(f.px.config(), cfg);
    assert_eq!(f.px.pending(), None);
    assert_eq!(
        f.px.try_execute().unwrap_err().unwrap(),
        Error::NothingPending.into()
    );
    let _ = xlm;
}

#[test]
fn proposals_need_the_admin_and_can_be_cancelled() {
    let f = Fixture::new();
    f.env.set_auths(&[]);
    assert!(f.px.try_propose(&Change::Timelock(10)).is_err());
    f.env.mock_all_auths();
    f.px.propose(&Change::Timelock(10));
    f.env.set_auths(&[]);
    assert!(f.px.try_cancel().is_err());
    f.env.mock_all_auths();
    f.px.cancel();
    assert_eq!(f.px.pending(), None);
    assert_eq!(
        f.px.try_cancel().unwrap_err().unwrap(),
        Error::NothingPending.into()
    );
}

#[test]
fn proposals_are_validated() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    let doge = Asset::Other(symbol_short!("DOGE"));
    let e = |c: Change| f.px.try_propose(&c).unwrap_err().unwrap();
    assert_eq!(
        e(Change::Sources(doge.clone(), f.sources("DOGE", 9))),
        Error::UnknownAsset.into()
    );
    assert_eq!(e(Change::RemoveAsset(doge)), Error::UnknownAsset.into());
    assert_eq!(
        e(Change::Timelock(31 * 86_400)),
        Error::InvalidParams.into()
    );
    let mut cfg = config();
    cfg.min_quorum = 4; // XLM has only three sources.
    assert_eq!(e(Change::Config(cfg)), Error::InvalidConfig.into());
    let mut cfg = config();
    cfg.max_spread_bps = 0;
    assert_eq!(e(Change::Config(cfg)), Error::InvalidConfig.into());
    let mut cfg = config();
    cfg.max_age = 24 * 3_600 + 1; // Older than a Blend pool accepts.
    assert_eq!(e(Change::Config(cfg)), Error::InvalidConfig.into());
    let _ = xlm;
}

#[test]
fn source_changes_reset_the_baseline() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    f.set_prices("XLM", 1, [100_000, 100_000, 100_000], [5, 5, 5]);
    f.px.checkpoint(&xlm);
    let mut two = f.sources("XLM", 1);
    two.pop_back();
    f.px.propose(&Change::Sources(xlm.clone(), two));
    f.advance(TIMELOCK);
    f.px.execute();
    assert_eq!(f.px.sources(&xlm).len(), 2);
    assert_eq!(f.px.baseline(&xlm), None);
}

#[test]
fn assets_can_be_removed() {
    let f = Fixture::new();
    let xlm = f.add("XLM", 1);
    let btc = f.add("BTC", 2);
    f.px.propose(&Change::RemoveAsset(xlm.clone()));
    f.advance(TIMELOCK);
    f.px.execute();
    assert_eq!(f.px.assets(), vec![&f.env, btc]);
    assert_eq!(f.px.check(&xlm).verdict, Verdict::UnknownAsset);
}

#[test]
fn admin_and_timelock_can_change() {
    let f = Fixture::new();
    let next = Address::generate(&f.env);
    f.px.propose(&Change::Admin(next.clone()));
    f.advance(TIMELOCK);
    f.px.execute();
    assert_eq!(f.px.admin(), next);
    f.px.propose(&Change::Timelock(3_600));
    f.advance(TIMELOCK);
    f.px.execute();
    assert_eq!(f.px.timelock(), 3_600);
}

#[test]
fn asset_limit_is_enforced() {
    let f = Fixture::new();
    for i in 0..crate::MAX_ASSETS {
        let name = std::format!("A{}", i);
        f.add(&name, i as u8);
    }
    let extra = Asset::Other(symbol_short!("EXTRA"));
    assert_eq!(
        f.px.try_add_asset(&extra, &f.sources("EXTRA", 200))
            .unwrap_err()
            .unwrap(),
        Error::TooManyAssets.into()
    );
}

// ---------------------------------------------------------------------
// Replay of the 22 February 2026 attack
// ---------------------------------------------------------------------
//
// On 22 Feb 2026 a Blend pool priced USTRY collateral from a single feed
// built on a thin Stellar DEX market. The attacker pushed that market from
// about $1.06 to about $107 and borrowed against the inflated collateral.
// About $10.2M left the pool.
//
// Below, the manipulated feed is the SEP-40 mock. The two other sources are
// stand-ins for independent feeds that kept reporting the real price; the
// real incident had no such second feed for USTRY, which is the point.

struct Pool<'a> {
    lend: mini_lend::MiniLendClient<'a>,
    ustry: Address,
    usdc: Address,
    attacker: Address,
}

fn pool<'a>(f: &Fixture<'a>, oracle: &Address) -> Pool<'a> {
    let env = &f.env;
    let issuer = Address::generate(env);
    let ustry = env
        .register_stellar_asset_contract_v2(issuer.clone())
        .address();
    let usdc = env.register_stellar_asset_contract_v2(issuer).address();
    let lend_id = env.register(
        mini_lend::MiniLend,
        (oracle.clone(), ustry.clone(), usdc.clone(), 7_500u32),
    );
    let lend = mini_lend::MiniLendClient::new(env, &lend_id);
    let lender = Address::generate(env);
    let attacker = Address::generate(env);
    // $10M of USDC in the pool, 7 decimals.
    token::StellarAssetClient::new(env, &usdc).mint(&lender, &(10_000_000 * ONE));
    lend.supply(&lender, &(10_000_000 * ONE));
    // The attacker holds 150,000 USTRY (about $159,000 at the real price).
    token::StellarAssetClient::new(env, &ustry).mint(&attacker, &(150_000 * ONE));
    lend.deposit(&attacker, &(150_000 * ONE));
    Pool {
        lend,
        ustry,
        usdc,
        attacker,
    }
}

/// The real price before and after the attack: $1.06 and $1.00.
const USTRY_REAL: i128 = 1_060_000;
const USTRY_PUMPED: i128 = 107_000_000;
const USDC_REAL: i128 = 1_000_000;

fn price_both(f: &Fixture, p: &Pool, ustry: [i128; 3]) {
    let now = f.now();
    let refl = |token: &Address, micros: i128| {
        f.reflector.set_price(
            &MockAsset::Stellar(token.clone()),
            &(micros * 100_000_000),
            &now,
        );
    };
    refl(&p.ustry, ustry[0]);
    refl(&p.usdc, USDC_REAL);
    f.redstone.set(
        &String::from_str(&f.env, "USTRY"),
        &((ustry[1] * 100) as u128),
        &(now * 1000),
    );
    f.redstone.set(
        &String::from_str(&f.env, "USDC"),
        &((USDC_REAL * 100) as u128),
        &(now * 1000),
    );
    f.chainlink
        .set(&f.data_id(10), &(ustry[2] * 1_000_000_000_000), &now);
    f.chainlink
        .set(&f.data_id(11), &(USDC_REAL * 1_000_000_000_000), &now);
}

fn guard_assets(f: &Fixture, p: &Pool) {
    for (token, ticker, tag) in [(&p.ustry, "USTRY", 10u8), (&p.usdc, "USDC", 11u8)] {
        let sources = vec![
            &f.env,
            Source {
                label: symbol_short!("reflector"),
                feed: Feed::Sep40(f.reflector.address.clone(), Asset::Stellar(token.clone())),
                decimals: REFLECTOR_DEC,
                max_age: 0,
            },
            Source {
                label: symbol_short!("redstone"),
                feed: Feed::RedStone(f.redstone.address.clone(), String::from_str(&f.env, ticker)),
                decimals: 8,
                max_age: 0,
            },
            Source {
                label: symbol_short!("chainlink"),
                feed: Feed::Chainlink(f.chainlink.address.clone(), f.data_id(tag)),
                decimals: CHAINLINK_DEC,
                max_age: 0,
            },
        ];
        f.px.add_asset(&Asset::Stellar(token.clone()), &sources);
    }
}

#[test]
fn replay_single_feed_pool_is_drained() {
    let f = Fixture::new();
    // The pool trusts the manipulable feed directly, as YieldBlox did.
    let p = pool(&f, &f.reflector.address);
    price_both(&f, &p, [USTRY_REAL, USTRY_REAL, USTRY_REAL]);
    // Honest limit: 150,000 x $1.06 x 75% = $119,250.
    assert!(p.lend.try_borrow(&p.attacker, &(120_000 * ONE)).is_err());

    // The thin market is pushed to $107.
    price_both(&f, &p, [USTRY_PUMPED, USTRY_REAL, USTRY_REAL]);
    // 150,000 x $107 x 75% = $12,037,500: the attacker takes the whole pool.
    let stolen = 10_000_000 * ONE;
    p.lend.borrow(&p.attacker, &stolen);
    assert_eq!(
        token::Client::new(&f.env, &p.usdc).balance(&p.attacker),
        stolen
    );
    assert_eq!(
        token::Client::new(&f.env, &p.usdc).balance(&p.lend.address),
        0
    );
}

#[test]
fn replay_parallax_pool_holds() {
    let f = Fixture::new();
    let p = pool(&f, &f.px.address);
    guard_assets(&f, &p);
    price_both(&f, &p, [USTRY_REAL, USTRY_REAL, USTRY_REAL]);
    f.px.checkpoint(&Asset::Stellar(p.ustry.clone()));

    // Same manipulation of the same feed.
    f.advance(60);
    price_both(&f, &p, [USTRY_PUMPED, USTRY_REAL, USTRY_REAL]);

    // Parallax drops the pumped feed and prices USTRY at $1.06.
    let guarded = f.px.lastprice(&Asset::Stellar(p.ustry.clone())).unwrap();
    assert_eq!(guarded.price, px(USTRY_REAL));

    // So the big borrow fails...
    let err = p
        .lend
        .try_borrow(&p.attacker, &(10_000_000 * ONE))
        .unwrap_err()
        .unwrap();
    assert_eq!(err, mini_lend::Error::InsufficientCollateral);
    // ...and only an honest-sized loan goes through.
    p.lend.borrow(&p.attacker, &(119_000 * ONE));
    assert_eq!(
        token::Client::new(&f.env, &p.usdc).balance(&p.lend.address),
        (10_000_000 - 119_000) * ONE
    );
}

#[test]
fn replay_two_feeds_poisoned_pool_pauses() {
    let f = Fixture::new();
    let p = pool(&f, &f.px.address);
    guard_assets(&f, &p);
    price_both(&f, &p, [USTRY_REAL, USTRY_REAL, USTRY_REAL]);
    f.px.checkpoint(&Asset::Stellar(p.ustry.clone()));

    // Worse case: two of the three feeds are pushed to $107 together. They
    // agree with each other, so the median alone would follow them, but the
    // jump from the baseline is far beyond 20% and Parallax refuses.
    f.advance(60);
    price_both(&f, &p, [USTRY_PUMPED, USTRY_PUMPED, USTRY_REAL]);
    assert_eq!(f.px.lastprice(&Asset::Stellar(p.ustry.clone())), None);
    let err = p
        .lend
        .try_borrow(&p.attacker, &(10_000_000 * ONE))
        .unwrap_err()
        .unwrap();
    assert_eq!(err, mini_lend::Error::OraclePriceUnavailable);
    assert_eq!(
        token::Client::new(&f.env, &p.usdc).balance(&p.lend.address),
        10_000_000 * ONE
    );

    // A checkpoint cannot be used to drag the baseline up, not even a step.
    f.advance(300);
    price_both(&f, &p, [USTRY_PUMPED, USTRY_PUMPED, USTRY_REAL]);
    let asset = Asset::Stellar(p.ustry.clone());
    assert_eq!(
        f.px.try_checkpoint(&asset).unwrap_err().unwrap(),
        Error::NotUnanimous.into()
    );
    assert_eq!(f.px.baseline(&asset).unwrap().price, px(USTRY_REAL));
}

#[test]
fn replay_stale_feeds_pool_pauses() {
    let f = Fixture::new();
    let p = pool(&f, &f.px.address);
    guard_assets(&f, &p);
    price_both(&f, &p, [USTRY_REAL, USTRY_REAL, USTRY_REAL]);
    // Two feeds stop updating for an hour.
    f.advance(3_600);
    f.reflector.set_price(
        &MockAsset::Stellar(p.ustry.clone()),
        &(USTRY_PUMPED * 100_000_000),
        &f.now(),
    );
    let err = p
        .lend
        .try_borrow(&p.attacker, &(1_000 * ONE))
        .unwrap_err()
        .unwrap();
    assert_eq!(err, mini_lend::Error::OraclePriceUnavailable);
}

// The same attack against Blend's own pool contracts.
mod blend;

// Every error code, each made to happen once.
mod errors;
