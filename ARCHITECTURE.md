# Architecture

Parallax sits between a lending pool and the oracles it already trusts. The
pool keeps calling the SEP-40 interface it knows (`lastprice(asset)`), and
Parallax answers with a price only when enough independent oracles agree.

```
          lending pool (e.g. Blend)
                 │  SEP-40: lastprice(asset), decimals()
                 ▼
        ┌──────────────────────┐        checkpoint(asset)   ┌─────────┐
        │   Parallax guard     │◀───────────────────────────│ keeper  │
        │  read → normalise →  │        events (refused,     │ service │
        │  fresh? → median →   │────────outlier, baseline)──▶│         │
        │  outliers → baseline │                             └─────────┘
        └──────────┬───────────┘                                  │
      ┌────────────┼──────────────┐                               │ /status
      ▼            ▼              ▼                               ▼ /events
  Reflector     RedStone       Chainlink                   ┌────────────┐
  (SEP-40)      (adapter)      (Data Feeds proxy)          │  web app   │
                                                           │ (static)   │
                                                           └────────────┘
                                                                 │
                                          Soroban RPC (read-only │ simulation,
                                          Varial for checkpoint) │
                                                                 ▼
                                                           Stellar network
```

## Components at a glance

| Component | Path | Language | Runs where | Talks to |
|---|---|---|---|---|
| Guard contract | `contracts/parallax` | Rust, soroban-sdk 30 | On chain | Reflector, RedStone, Chainlink contracts |
| Demo feed | `contracts/mock-oracle` | Rust | On chain (testnet replay, tests) | Nothing |
| Demo pool | `contracts/mini-lend` | Rust | On chain (testnet replay, tests) | A SEP-40 price contract, two tokens |
| Arena | `contracts/arena` | Rust | On chain (testnet only) | Deploys a guard, three demo feeds and two demo pools for each visitor |
| Client | `packages/parallax-js` | TypeScript | Browser, Node | Soroban RPC |
| Keeper | `services/keeper` | TypeScript, Node 22 | Any server, or the GitHub Action every 15 minutes | Soroban RPC, the guard |
| Web app | `app` | React 19, Vite 8 | Static hosting (Vercel) | Soroban RPC, optional keeper, Varial wallet, Friendbot (testnet) |
| Scripts | `scripts` | Bash, Stellar CLI, jq | A developer machine or CI | Testnet, Friendbot |

There is no database and no server the app depends on. Everything the app
shows comes from the chain, and the keeper only adds history that outlives the
RPC event window.

## How one read flows

1. A pool calls `lastprice(asset)` on the guard.
2. The guard loads the asset's sources (2 to 8) and the shared settings.
3. **Read.** Each source is read through a `try_` call, so a source that
   panics, is missing or returns garbage is marked *Unavailable* and the read
   goes on.
4. **Normalise.** Each price is rescaled from the source's decimals to the
   guard's 7 decimals with checked arithmetic. Zero, negative or overflowing
   values are *Invalid*.
5. **Fresh?** A reading dated more than 60 seconds in the future is *Invalid*.
   A reading older than its source's `max_age` (or the guard's `max_age` when
   the source sets 0) is *Stale*.
6. **Quorum.** Fewer than `min_quorum` fresh readings gives **NoQuorum**.
7. **Median and outliers.** The guard takes the median of the fresh readings
   and measures each one's distance from it in basis points. Anything further
   than `max_spread_bps` is an *Outlier*. With the `Drop` policy outliers are
   ignored as long as a quorum still agrees; with `Refuse` any outlier refuses.
   Too few agreeing sources gives **Disagreement**. The agreeing set is then
   checked again against its own median.
8. **Baseline.** The baseline is the last price every source agreed on. A median
   more than `max_jump_bps` away from it gives **BaselineJump**. A baseline older
   than `baseline_max_age` is skipped, but only when every source is fresh and
   agrees; while any source dissents or is missing it binds at any age. With no
   baseline stored, a price that isn't unanimous gives **NoBaseline**.
9. **Answer.** On **Accepted** the pool gets the median, timestamped with the
   oldest agreeing reading. On any refusal it gets `None`, which a SEP-40 pool
   already treats as "no price", and the guard emits a `refused` event.

`check(asset)` runs the same steps and returns a `Report` with every reading
and its status, without emitting anything. The web app and the keeper use it
to explain each decision.

## Contract (`contracts/parallax`)

| File | Role |
|---|---|
| `lib.rs` | Public interface: SEP-40 (`base`, `assets`, `decimals`, `resolution`, `lastprice`, `price`, `prices`), reports (`check`, `sources`, `config`, `baseline`), keeper (`checkpoint`), admin (`add_asset`, `propose`, `execute`, `cancel`, `pending`, `admin`, `timelock`), and input validation |
| `feeds.rs` | One reader per oracle family. A failing source is caught and counted as unavailable, so one broken oracle can't break the guard. Validates a source when it is added (decimals, staleness limit) |
| `guard.rs` | The decision: staleness (per source, falling back to the guard's `max_age`), quorum, median, outlier policy, baseline jump. Pure over the readings, so it is tested without oracles |
| `math.rs` | Decimal scaling, median, deviation in basis points and clamping, all checked against overflow |
| `storage.rs` | Instance storage for settings, persistent storage per asset, TTL bumps |
| `events.rs` | `refused`, `outlier`, `baseline`, `asset_added`, `proposed`, `executed`, `cancelled` |
| `errors.rs` | Contract errors 1 to 13 |
| `types.rs` | `Asset`, `Feed`, `Source`, `Config`, `Reading`, `Report`, `Verdict`, `Change`, `Pending` |
| `test.rs` | Unit tests of every verdict and the admin flow, plus the replay tests of the February 2026 attack |

### Oracle families

| `Feed` variant | Call made | Price decimals | Timestamp |
|---|---|---|---|
| `Sep40(oracle, asset)` | `lastprice(asset)` | Checked against the oracle's `decimals()` when the source is added | Seconds |
| `RedStone(adapter, feed_id)` | `read_price_data_for_feed(feed_id)` | Always 8 | Milliseconds, divided by 1000 |
| `Chainlink(proxy, data_id)` | `latest_round(data_id, decimals)` | Set on the source | Seconds |

Addresses and where each one was checked are in [`docs/oracles.md`](docs/oracles.md).

### Storage layout

| Kind | Key | Value | Lifetime |
|---|---|---|---|
| Instance | Admin, Base, Decimals, Resolution, Timelock, Config, Assets, Pending | Settings | Bumped to 30 days by the constructor, `lastprice`, `checkpoint`, `add_asset`, `propose` and `execute` |
| Persistent | `Sources(asset)` | `Vec<Source>` | Bumped to 60 days when read or written |
| Persistent | `Baseline(asset)` | `PriceData` | Bumped to 60 days when read or written; removed when the asset's sources change |

### Limits

| Constant | Value | Why |
|---|---|---|
| `MAX_SOURCES` | 8 | Fixed-size arrays in the hot path, bounded CPU per read |
| `MAX_ASSETS` | 32 | Bounded `assets()` and keeper work |
| `MAX_TIMELOCK` | 30 days | An admin can't lock the guard forever by mistake |
| `MAX_SOURCE_AGE` | 24 hours | Blend pools reject anything older. Also caps the guard's own `max_age` |
| `MAX_SOURCE_DECIMALS` / `MAX_DECIMALS` | 18 | Keeps rescaling inside `i128` |
| `FUTURE_TOLERANCE_SECS` | 60 | Clock skew between oracles and the ledger |
| `max_spread_bps` | at most 5,000 | A "spread" of more than 50% isn't agreement |
| `min_quorum` | at least 2 | One source alone is what Parallax exists to avoid |

### Verdicts

| Code | Verdict | When |
|---|---|---|
| 0 | Accepted | A quorum of fresh sources agrees and the median passes the baseline check |
| 1 | UnknownAsset | The asset isn't guarded |
| 2 | NoQuorum | Fewer fresh, valid sources than `min_quorum` |
| 3 | Disagreement | Outliers leave fewer than `min_quorum` agreeing (or any outlier, with `Refuse`) |
| 4 | BaselineJump | The median moved more than `max_jump_bps` from the baseline |
| 5 | NoBaseline | No baseline is stored and at least one source is missing or disagrees |

### Reading statuses

0 Agrees, 1 Stale, 2 Unavailable, 3 Invalid, 4 Outlier.

### Errors

1 NotInitialized, 2 InvalidConfig, 3 InvalidSources, 4 AssetExists,
5 UnknownAsset, 6 ChangePending, 7 NothingPending, 8 TooEarly,
9 PriceUnavailable, 10 BaselineTooRecent, 11 InvalidParams, 12 TooManyAssets,
13 NotUnanimous. [`docs/ERRORS.md`](docs/ERRORS.md) says what raises each one,
when, and what to do. A pool reading prices never sees them.

### Who can call what

| Function | Caller | Effect |
|---|---|---|
| SEP-40 reads, `check`, `sources`, `config`, `baseline`, `pending` | Anyone | Read only (`lastprice` also emits events) |
| `checkpoint(asset)` | Anyone, once per `resolution` seconds per asset | Stores the price as the baseline if every source is fresh and agrees, clamped to `max_jump_bps` from a fresh previous baseline |
| `add_asset` | Admin | Starts guarding a new asset at once |
| `propose(change)` | Admin | Queues one change with `eta = now + timelock` |
| `execute()` | Anyone, after `eta` | Applies the queued change after validating it again |
| `cancel()` | Admin | Drops the queued change |

There is no upgrade function. A new version is a new contract that pools opt
into.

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

The scripts put each refusal on the ledger. The Stellar CLI won't send a call
that fails in simulation, so `scripts/lib.sh` simulates an allowed call, raises
the amount, signs and sends it: the transaction fails on chain and can be opened
in an explorer. `scripts/blend-testnet.sh` also records two patient liars at
$1.25 failing to store a new baseline (`NotUnanimous`).

## The arena

`contracts/arena` is the stage behind the app's *Be the liar* page. `open`
deploys three `mock-oracle` feeds, a Parallax guard and two `mini-lend` pools for
the caller, from the wasm hashes given at construction, and fills them from a
treasury of demo tokens. `push` sets a feed, `attack` asks both pools for the
same loan, and `rewrite` calls `checkpoint`. The guard has the live guard's
settings except for a 5-second `resolution`, so an attacker can retry every
ledger. Opening a round costs about 21M instructions and 26 writes, against
testnet's limits of 400M and 200.

## Client (`packages/parallax-js`)

Typed reads and writes through Soroban RPC simulation (`ContractClient`,
`ParallaxClient`, `MiniLendClient`), ScVal conversion, event decoding, network
constants, and `guard.ts`, a TypeScript port of the decision logic that the app
uses for its "what if" simulations and for judging mainnet pools. Tests check the port against the same cases
as the contract. `interface.test.ts` holds the hand-written encoding to the
compiled contract's interface (`contracts/parallax/interface.*`, written by
`npm run contracts:interface`): every call byte for byte, every result, enum,
error code and event. CI fails if the committed interface stops matching the
build.

## Keeper (`services/keeper`)

Reads the guarded assets from the chain, calls `checkpoint` for each on a
schedule when every source agrees (skipping `BaselineTooRecent`), and stores refusal and outlier events
as JSON lines so the history outlives RPC's event window. HTTP: `/health`,
`/status`, `/events?limit=&contract=`. Settings: `STELLAR_RPC_URL`,
`STELLAR_NETWORK_PASSPHRASE`, `PARALLAX_DEPLOYMENT` or `PARALLAX_CONTRACTS`,
`KEEPER_SECRET` (or `KEEPER_FRIENDBOT=1` on testnet), `KEEPER_INTERVAL`,
`KEEPER_DATA_DIR`, `PORT`.

The `Keeper` GitHub Action asks for one pass every 15 minutes with a fresh
Friendbot key, so the testnet guard keeps a baseline without anyone hosting a
server. GitHub skips many scheduled runs (AUDIT F-02).

## App (`app`)

React and Vite, hash routes (`#/`, `#/feeds`, `#/liar`, `#/replay`,
`#/integrate`, `#/docs`), no backend of its own. Reads come straight from Soroban
RPC through the client. `checkpoint` on the live guard is signed in Varial
(formerly Freighter); *Be the liar* signs with a throwaway testnet key kept in
memory. *Check a pool* also reads mainnet, through a public RPC. Theme tokens
in `src/styles/tokens.css` drive both themes, and the switch animates with the
View Transitions API, falling back to a cross-fade. When no deployment is
present or RPC is unreachable, the app shows demo data and labels it as demo.

## Deployment topology

| Piece | How it is deployed |
|---|---|
| Contracts | `scripts/deploy-testnet.sh`, locally or from the **Deploy to testnet** Action, with a throwaway Friendbot key. Writes `deployments/testnet.json` |
| Keeper | The **Keeper** Action every 15 minutes, or `npm run keeper` on any host |
| App | Static build (`app/dist`), for example on Vercel with the settings in `vercel.json` (repository root) or `app/vercel.json` (root directory `app`) |
| CI | The **CI** Action: `cargo fmt`, `clippy -D warnings`, `cargo test`, wasm build, the arena test on that wasm, TypeScript build, typecheck and tests |
