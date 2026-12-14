# Architecture

```
          lending pool (e.g. Blend)
                 │  SEP-40: lastprice(asset), decimals()
                 ▼
        ┌──────────────────────┐        checkpoint(asset)   ┌─────────┐
        │   Parallax guard     │◀───────────────────────────│ keeper  │
        │  read → normalise →  │        events (refused,     │ service │
        │  fresh? → median →   │────────outlier, baseline)──▶│         │
        │  outliers → baseline │                             └─────────┘
        └──────────┬───────────┘
      ┌────────────┼──────────────┐
      ▼            ▼              ▼
  Reflector     RedStone       Chainlink
  (SEP-40)      (adapter)      (Data Feeds proxy)
```

## Contract (`contracts/parallax`)

| File | Role |
|---|---|
| `lib.rs` | Public interface: SEP-40 (`base`, `assets`, `decimals`, `resolution`, `lastprice`, `price`, `prices`), reports (`check`, `sources`, `config`, `baseline`), keeper (`checkpoint`), admin (`add_asset`, `propose`, `execute`, `cancel`, `pending`, `admin`, `timelock`) |
| `feeds.rs` | One reader per oracle family. A failing source is caught and counted as unavailable, so one broken oracle can't break the guard |
| `guard.rs` | The decision: staleness (per source, falling back to the guard's `max_age`), quorum, median, outlier policy, baseline jump. Pure over the readings, so it is tested without oracles |
| `math.rs` | Decimal scaling, median, deviation in basis points, all checked against overflow |
| `storage.rs` | Instance storage for settings, persistent storage per asset, TTL bumps |
| `events.rs` | `refused`, `outlier`, `baseline`, `asset_added`, `proposed`, `executed`, `cancelled` |
| `errors.rs` | Contract errors 1 to 12 |
| `test.rs` | Unit tests of every verdict and the admin flow, plus four replay tests of the February 2026 attack |

### Verdicts

| Code | Verdict | When |
|---|---|---|
| 0 | Accepted | A quorum of fresh sources agrees and the median passes the baseline check |
| 1 | UnknownAsset | The asset isn't guarded |
| 2 | NoQuorum | Fewer fresh, valid sources than `min_quorum` |
| 3 | Disagreement | Outliers leave fewer than `min_quorum` agreeing (or any outlier, with `Refuse`) |
| 4 | BaselineJump | The median moved more than `max_jump_bps` from a recent baseline |

### Reading statuses

0 Agrees, 1 Stale, 2 Unavailable, 3 Invalid, 4 Outlier.

### Errors

1 NotInitialized, 2 InvalidConfig, 3 InvalidSources, 4 AssetExists,
5 UnknownAsset, 6 ChangePending, 7 NothingPending, 8 TooEarly,
9 PriceUnavailable, 10 BaselineTooRecent, 11 InvalidParams, 12 TooManyAssets.

## The replay

`contracts/mock-oracle` is a settable SEP-40 feed and `contracts/mini-lend` is a
minimal pool that lends against a SEP-40 price at a collateral factor. The
replay (in tests, and on testnet via `scripts/replay-testnet.sh`) sets up three
feeds at $1.06, two pools with 1,000,000 DUSDC each, one on `thin_dex` alone and
one on Parallax, and has an attacker deposit 12,500 DUSTRY in each. Then
`thin_dex` jumps to $107:

- the single-feed pool lends the attacker all 1,000,000 DUSDC;
- Parallax drops `thin_dex` as an outlier, answers $1.06, and the same borrow
  fails with `InsufficientCollateral`;
- when a second feed is pushed too, the median follows but the baseline check
  refuses the 100x jump, and the guarded pool stops borrowing.

## Client (`packages/parallax-js`)

Typed reads and writes through Soroban RPC simulation (`ContractClient`,
`ParallaxClient`, `MiniLendClient`), ScVal conversion, event decoding, network
constants, and `guard.ts`, a TypeScript port of the decision logic that the app
uses for its "what if" simulations. Tests check the port against the same cases
as the contract.

## Keeper (`services/keeper`)

Reads the guarded assets from the chain, calls `checkpoint` for each on a
schedule (skipping `BaselineTooRecent`), and stores refusal and outlier events
as JSON lines so the history outlives RPC's event window. HTTP: `/health`,
`/status`, `/events?limit=&contract=`.

## App (`app`)

React and Vite, hash routes, no backend of its own. Reads come straight from
Soroban RPC through the client; the one write, `checkpoint`, is signed in
Freighter. Theme tokens in `src/styles/tokens.css` drive both themes, and the
switch animates with the View Transitions API, falling back to a cross-fade.
