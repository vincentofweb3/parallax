//! Data types shared by the contract, its events and its callers.
//!
//! `Asset` and `PriceData` match SEP-40 exactly, so any contract that
//! already reads a SEP-40 oracle (a Blend pool, for example) can read
//! Parallax without changes.

use soroban_sdk::{contracttype, Address, BytesN, String, Symbol, Vec};

/// SEP-40 asset identifier.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    /// A Stellar token, by its contract address (what Blend pools pass).
    Stellar(Address),
    /// Any other asset, by ticker (for example `BTC`).
    Other(Symbol),
}

/// SEP-40 price record: `price` is scaled by `10^decimals()`, `timestamp`
/// is in Unix seconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Where a source price comes from. Each variant is one oracle family's own
/// read interface; Parallax normalises all of them to SEP-40.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Feed {
    /// A SEP-40 oracle (Reflector, a RedStone SEP-40 contract, Chainlink's
    /// SEP-40 adapter...) and the asset as *that oracle* names it.
    Sep40(Address, Asset),
    /// A Chainlink Data Feeds proxy and the feed's 32-byte `data_id`.
    Chainlink(Address, BytesN<32>),
    /// A RedStone price adapter and its feed id (for example `"BTC"`).
    RedStone(Address, String),
}

/// One configured price source for an asset.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Source {
    /// Short display name, shown in reports and events (`reflector`).
    pub label: Symbol,
    pub feed: Feed,
    /// Decimals of the price this source returns. For Chainlink this is also
    /// the precision requested from the proxy.
    pub decimals: u32,
    /// Longest this source may go without an update, in seconds, or 0 to use
    /// the guard's `max_age`. Push oracles that update on a deviation
    /// threshold (RedStone, Chainlink) only write on a heartbeat while the
    /// price is steady, so their limit follows that heartbeat. At most 24
    /// hours, the oldest price a Blend pool accepts.
    pub max_age: u64,
}

/// What to do with a fresh source that sits too far from the median.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum OutlierPolicy {
    /// Ignore it, as long as enough other sources still agree. (Default.)
    Drop = 0,
    /// Refuse to answer whenever any fresh source disagrees.
    Refuse = 1,
}

/// Guard thresholds. All of them can be changed only through the timelock.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    /// A reading older than this many seconds is stale and ignored. At most
    /// 24 hours.
    pub max_age: u64,
    /// The largest distance from the median, in basis points, that still
    /// counts as agreeing. 200 = 2%.
    pub max_spread_bps: u32,
    /// The fewest fresh, agreeing sources needed to answer. At least 2.
    pub min_quorum: u32,
    pub outlier_policy: OutlierPolicy,
    /// The largest move from the stored baseline, in basis points, before
    /// Parallax refuses. 0 turns the baseline check off.
    pub max_jump_bps: u32,
    /// A baseline older than this many seconds is not used, as long as every
    /// source agrees. While any source dissents, the baseline still binds.
    pub baseline_max_age: u64,
}

/// What happened to one source during a read.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ReadStatus {
    /// Fresh and within the spread of the median. Used.
    Agrees = 0,
    /// Older than `max_age`. Ignored.
    Stale = 1,
    /// The call failed or returned nothing. Ignored.
    Unavailable = 2,
    /// Zero, negative, overflowing or future-dated. Ignored.
    Invalid = 3,
    /// Fresh but too far from the median. Dropped or caused a refusal.
    Outlier = 4,
}

/// One source's reading, normalised to Parallax's decimals.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reading {
    pub label: Symbol,
    /// Normalised price (0 when unavailable).
    pub price: i128,
    pub timestamp: u64,
    pub status: ReadStatus,
    /// Distance from the median, in basis points (0 when not compared).
    pub deviation_bps: u32,
}

/// The outcome of a guarded read.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Verdict {
    /// A price was returned.
    Accepted = 0,
    /// The asset is not configured.
    UnknownAsset = 1,
    /// Too few fresh, valid sources.
    NoQuorum = 2,
    /// Fresh sources disagree and too few agree with each other.
    Disagreement = 3,
    /// The agreed price moved too far from the stored baseline.
    BaselineJump = 4,
    /// Not every source agrees, and no baseline is stored to settle it.
    NoBaseline = 5,
}

/// Full explanation of a guarded read, returned by `check`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Report {
    pub asset: Asset,
    pub verdict: Verdict,
    /// The guarded price (0 unless `verdict` is `Accepted`).
    pub price: i128,
    /// Oldest timestamp among the sources used.
    pub timestamp: u64,
    /// How many sources the answer is the median of.
    pub sources_used: u32,
    /// How many fresh sources were dropped as outliers.
    pub outliers: u32,
    /// The baseline compared against (0 when none was used).
    pub baseline: i128,
    pub readings: Vec<Reading>,
}

/// A settings change that waits out the timelock.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Change {
    Config(Config),
    Sources(Asset, Vec<Source>),
    RemoveAsset(Asset),
    Admin(Address),
    Timelock(u64),
}

/// A proposed change and the earliest time it can be executed.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pending {
    pub change: Change,
    pub eta: u64,
}
