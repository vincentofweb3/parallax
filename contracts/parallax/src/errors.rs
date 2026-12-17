use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
    /// A threshold is out of its allowed range (see `validate_config`).
    InvalidConfig = 2,
    /// A source list is empty, too long, or a source failed validation.
    InvalidSources = 3,
    /// `add_asset` was called for an asset that already has sources. Use
    /// `propose(Change::Sources(..))` to change an existing asset.
    AssetExists = 4,
    /// The asset is not configured.
    UnknownAsset = 5,
    /// Another change is already waiting in the timelock.
    ChangePending = 6,
    /// No change is waiting.
    NothingPending = 7,
    /// The timelock has not passed yet.
    TooEarly = 8,
    /// The guard refused to give a price, so no baseline can be stored.
    PriceUnavailable = 9,
    /// A baseline was stored less than one `resolution` ago.
    BaselineTooRecent = 10,
    /// Decimals or resolution out of range.
    InvalidParams = 11,
    /// Too many assets configured.
    TooManyAssets = 12,
    /// A baseline can only be stored while every source is fresh and agrees.
    NotUnanimous = 13,
}
