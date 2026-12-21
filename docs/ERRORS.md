# Error codes

The guard fails a call with one of these codes. The number is what a
transaction result shows (`Error(Contract, #13)`); the name is the variant in
[`errors.rs`](../contracts/parallax/src/errors.rs) and in the client's
`PARALLAX_ERRORS`.

**A pool reading prices never sees them.** `lastprice`, `price`, `prices` and
`check` don't fail when there is no price: they return `None`, or a report
with a refusal verdict. These codes come from the keeper's `checkpoint`, from
administration, and from `sources`.

Every code is made to happen once, through the public client, in
[`every_error_code_can_happen`](../contracts/parallax/src/test/errors.rs).
CI runs [`scripts/check-errors.mjs`](../scripts/check-errors.mjs), which fails
if this table, the contract and the client stop listing the same codes.

| Code | Name | Raised by | When | What to do |
|---:|---|---|---|---|
| 1 | `NotInitialized` | Any call that reads a setting | A setting is missing from the contract's storage. The constructor stores every setting, so a deployed guard doesn't return this | Check that the address is a Parallax guard on the network you're calling |
| 2 | `InvalidConfig` | `__constructor`, `propose`, `execute` | A setting is out of range: `max_age` is 0 or over 24 hours, `max_spread_bps` is 0 or over 5,000, `min_quorum` is under 2 or over 8, or `max_jump_bps` is set while `baseline_max_age` is 0. Also when a new `min_quorum` is higher than the number of sources some guarded asset has | Fix the setting. Lower `min_quorum`, or add sources to that asset first |
| 3 | `InvalidSources` | `add_asset`, `propose`, `execute` | Fewer sources than `min_quorum`, or more than 8. Two sources share a label or a feed. A source declares more than 18 decimals or a `max_age` over 24 hours. A SEP-40 source's `decimals()` differs from the declared decimals, or a RedStone source isn't declared at 8 decimals | Fix the source list |
| 4 | `AssetExists` | `add_asset` | The asset is already guarded | Change its sources with `propose(Change::Sources(..))`, which waits for the timelock |
| 5 | `UnknownAsset` | `sources`, `checkpoint`, `propose`, `execute` | The asset isn't guarded. `Asset::Stellar(address)` and `Asset::Other(symbol)` are different assets | Check which form the guard uses (`assets()` lists them), or add the asset |
| 6 | `ChangePending` | `propose` | Another change is already waiting in the timelock | Execute it once its time has come, or `cancel` it |
| 7 | `NothingPending` | `execute`, `cancel` | No change is waiting | Nothing to do |
| 8 | `TooEarly` | `execute` | The timelock hasn't passed | Wait until `pending().eta` (24 hours after the proposal on the live guard) |
| 9 | `PriceUnavailable` | `checkpoint` | The guard would give no price right now, before the baseline is even consulted: too few fresh sources, or they disagree | Wait until the sources are fresh and agree. The keeper tries again on its next run |
| 10 | `BaselineTooRecent` | `checkpoint` | The last baseline was stored less than `resolution()` seconds ago (300 on the live guard) | Try again after `resolution()` seconds |
| 11 | `InvalidParams` | `__constructor`, `propose`, `execute` | `decimals` over 18, `resolution` of 0, or a timelock over 30 days | Fix the parameter |
| 12 | `TooManyAssets` | `add_asset` | 32 assets are already guarded | Remove one with `propose(Change::RemoveAsset(..))` |
| 13 | `NotUnanimous` | `checkpoint` | There is a price, but not every source is fresh and agrees, so it isn't stored as the baseline. A majority can price an asset but can't change what the guard remembers | Nothing is wrong: the old baseline stays. Try again when every source agrees |
