//! Events. Indexers and the dashboard use these to explain every refusal.

use soroban_sdk::{contractevent, Symbol};

use crate::types::{Asset, Verdict};

/// Emitted when a read is refused. A pool that treats a missing price as
/// "pause" keeps the transaction, so the event is recorded on chain.
#[contractevent(topics = ["refused"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Refused {
    #[topic]
    pub asset: Asset,
    pub verdict: Verdict,
    pub fresh: u32,
}

/// Emitted when a fresh source was ignored because it sat too far from the
/// median, while enough other sources still agreed.
#[contractevent(topics = ["outlier"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OutlierDropped {
    #[topic]
    pub asset: Asset,
    pub label: Symbol,
    pub deviation_bps: u32,
}

#[contractevent(topics = ["asset_added"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetAdded {
    #[topic]
    pub asset: Asset,
    pub sources: u32,
}

#[contractevent(topics = ["baseline"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BaselineStored {
    #[topic]
    pub asset: Asset,
    pub price: i128,
}

#[contractevent(topics = ["proposed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChangeProposed {
    pub eta: u64,
}

#[contractevent(topics = ["executed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChangeExecuted {
    pub at: u64,
}

#[contractevent(topics = ["cancelled"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChangeCancelled {
    pub at: u64,
}
