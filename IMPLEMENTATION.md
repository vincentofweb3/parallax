# Implementation

This document explains how Parallax was built: the goal of each part, the
decisions behind it, how it is tested, what is running on testnet today, and
what is left before mainnet. [`ARCHITECTURE.md`](ARCHITECTURE.md) describes the
shape of the system; this file describes how it got that shape.

## 1. The problem it solves

On 22 February 2026 the YieldBlox pool on Blend priced USTRY from a single
Reflector feed that followed a thin DEX market. The feed went from about $1.05
to about $107 and the attacker borrowed against the inflated collateral. About
$10.2M was drained; about $7.3M of it (48M XLM) was later frozen on chain.
Blend's oracle wrapper compared each price only with the previous window, so a
single large step got through. Every pool that reads one oracle has the same
exposure.

Parallax is a drop-in SEP-40 price contract. A pool points at Parallax instead
of one oracle, and Parallax answers only when independent oracles agree and
the price hasn't jumped too far from the last one they all agreed on. The pool's
code doesn't change, because a refusal is the `None` that SEP-40 pools already
handle as "no price".

## 2. Goals and non-goals

| Goal | How it is met |
|---|---|
| No change to the pool | Parallax implements SEP-40 (`base`, `assets`, `decimals`, `resolution`, `lastprice`, `price`, `prices`) and returns `None` when it refuses |
| One bad oracle can't move the price | Median of at least two fresh sources, with outliers beyond `max_spread_bps` dropped or refused |
| A majority of bad oracles can't move it far, ever | A baseline that moves only when every source agrees |
| All oracles going wrong together can't move it quickly | The baseline moves at most `max_jump_bps` per `resolution` window |
| One broken oracle can't break the guard | Every source is read through a `try_` call; a failure is counted, not thrown |
| Every decision can be explained | `check(asset)` returns each reading, its status and its distance from the median |
| Settings can't change under a pool without warning | Every change except adding a new asset waits for a timelock |
| Anyone can keep it running | `checkpoint` and `execute` are permissionless; the keeper is optional |

Non-goals: Parallax is not an oracle and makes up no prices; it keeps no price
history beyond the latest baseline; it does not liquidate or pause pools by
itself; and it has no upgrade path, by design.

## 3. Decisions and trade-offs

**Median, not average.** One extreme value moves an average without limit but
can't move the median of three. `math.rs` has a test that a huge value cannot
move a median of three.

**Drop outliers by default.** With three sources and `Drop`, one poisoned feed
is ignored and pools keep working. With `Refuse`, any disagreement stops
borrowing, which is safer but pauses pools whenever one feed lags. The default
is `Drop`; a deployment can choose `Refuse` through the timelock.

**Quorum of two.** Fewer than two fresh, agreeing sources refuses. One source
alone is the situation Parallax exists to prevent.

**Per-source staleness.** The first testnet deploy used one 10-minute limit for
every source. RedStone and Chainlink update hourly on testnet (their heartbeat),
so the live guard refused every asset with "too few fresh sources" even though
the three prices agreed. Each `Source` now carries its own `max_age` (0 means
"use the guard's limit"), capped at 24 hours because a Blend pool rejects any older
price. The deploy script sets Reflector to the guard's 10 minutes and RedStone and
Chainlink to 24 hours. See findings F-01 and F-14 in [`AUDIT.md`](AUDIT.md).

**A majority sets the price; only everyone sets the memory.** A coordinated move
of most sources is the case a median can't catch. The baseline catches it: a new
median more than `max_jump_bps` (20%) away is refused. Anyone may call
`checkpoint` once per `resolution` (5 minutes) per asset to update the baseline,
which raises the question of who may move it.

The first version let any accepted price do it, 20% per call. That was a hole:
two pushed sources out of three could walk the baseline up in small steps, and a
test against Blend's pool drained it in 130 minutes (AUDIT F-12). They could also
wait a day for the baseline to expire (F-13). Now the two jobs have different
bars. A quorum is enough to price an asset near the baseline, so one late or
broken source doesn't pause a pool. Moving the baseline, replacing an old one or
storing the first one needs **every** source to be fresh and to agree. One
honest source is then enough to keep the others from rewriting history, for as
long as it keeps disagreeing.

What it costs: a source that dies for good freezes the baseline until the admin
replaces it (F-15). What it can't do: when every source lies together nobody
dissents, and the 20% step only slows them down. In a real crash every source
reports the move, so the baseline follows it.

**Timestamp of the answer.** An accepted price carries the timestamp of the
oldest agreeing reading, so a pool that checks age sees the most conservative
value.

**Timelocked admin, no upgrade.** `propose` queues one change; `execute` applies
it after the timelock (1 day by default, at most 30 days) and validates it
again; `cancel` drops it. Adding a brand-new asset is immediate, because no
pool can be relying on a price Parallax didn't give before. There is no
upgrade function, so the code a pool reviewed is the code it keeps calling.

**Fixed-size arrays in the hot path.** The guard works over at most 8 sources
with stack arrays, so CPU and memory per read are bounded and predictable.

**Checked arithmetic everywhere.** Rescaling, deviation and clamping use
checked or saturating `i128`/`u128` operations, and the release profile keeps
`overflow-checks = true`.

## 4. Component by component

### Contract (`contracts/parallax`)

- `feeds.rs` has one reader per oracle family (SEP-40, RedStone adapter,
  Chainlink proxy). Each uses the generated `try_` client call, so a panic or a
  missing contract becomes `None`. RedStone timestamps are converted from
  milliseconds. When a source is added, SEP-40 decimals are checked against the
  oracle's own `decimals()`, RedStone must use 8, and `max_age` must be at most
  24 hours.
- `guard.rs` holds the pure decision described in `ARCHITECTURE.md`, with the
  reading statuses and verdicts recorded for every source.
- `lib.rs` is the public interface. `lastprice` emits `refused` or `outlier`
  events; `check` emits nothing. Validation of settings and sources lives here
  (`check_config`, `check_sources`, `check_change`).
- `storage.rs` keeps settings in instance storage and per-asset data in
  persistent storage, bumping TTLs on use.

### Demo contracts

- `contracts/mock-oracle`: a SEP-40 oracle whose admin can set prices or take
  it offline. Used by the tests and the testnet replay only.
- `contracts/mini-lend`: a minimal pool with `supply`, `deposit`, `borrow`,
  `repay` and `withdraw`, priced by any SEP-40 contract with a collateral
  factor. It exists to show the attack and the defence on chain; it is not a
  production pool.
- `contracts/arena`: the stage behind *Be the liar*. It deploys a private guard,
  three feeds and two pools for each visitor and plays the issuer, the lender and
  the borrower, so a visitor needs no wallet, tokens or trustlines. It uses the
  same compiled guard as everything else.

### Client (`packages/parallax-js`)

`@parallax-oracle/client` wraps Soroban RPC simulation with typed methods
(`lastprice`, `check`, `sources`, `config`, `baseline`, `checkpoint` and the
admin calls), converts every contract type to and from `ScVal`, decodes events,
and carries the verified oracle addresses for testnet and mainnet. `guard.ts`
is a line-for-line TypeScript port of the decision so the app can simulate
"what if this feed went stale" without a transaction.

### Keeper (`services/keeper`)

A small Node service. Each pass reads the guarded assets, runs `check` on each,
calls `checkpoint` when every source agrees and the last baseline is older than
the resolution, and logs each source's status, age and price. It stores
`refused` and `outlier` events as JSON lines and serves `/health`, `/status`
and `/events`. It runs every 15 minutes from the **Keeper** GitHub Action with a
fresh Friendbot key, so no secret is stored anywhere.

### Web app (`app`)

Pages: overview, live feeds dashboard, *Be the liar*, attack replay, integration
guide, docs and a 404 page. *Be the liar* plays on testnet with a throwaway key made
in the tab. The integration guide's *Check a pool* reads any Blend pool on mainnet
or testnet, names the oracle behind it, and runs the guard's rules over Reflector
and RedStone for each of its tokens. The dashboard reads the deployed guard and shows every source,
its age against its own limit, its distance from the median and the verdict,
with "what if" toggles that run the TypeScript port. The replay page walks
through the recorded testnet transactions. Light and dark themes share one set
of tokens, and the switch animates with the View Transitions API. When nothing
is deployed or RPC is unreachable, the app shows demo data and says so.

### Scripts and CI

- `scripts/deploy-testnet.sh` builds the wasm, funds a throwaway key with
  Friendbot, deploys the guard over the real testnet feeds, stores a baseline
  for each asset, runs the replay and writes `deployments/testnet.json`.
- `scripts/replay-testnet.sh` deploys the demo oracle, tokens and two pools and
  records each step's transaction hash, including the refused borrows, which are
  sent so that they fail on the ledger.
- `scripts/blend-testnet.sh` does the same with Blend's own contracts, and
  `scripts/arena-testnet.sh` deploys the arena and fills its treasury.
- `.github/workflows/ci.yml` runs `cargo fmt`, `clippy -D warnings`,
  `cargo test`, the wasm build, the TypeScript builds, typecheck and tests.
- `.github/workflows/deploy-testnet.yml` runs the deploy script and commits the
  deployment record.
- `.github/workflows/keeper.yml` runs one keeper pass every 15 minutes.

## 5. Testing

| Suite | Count | Run with |
|---|---|---|
| Guard contract (`test.rs`) | 39 | `cargo test -p parallax` |
| Math (`math.rs`) | 5 | `cargo test -p parallax math` |
| Against Blend's pool wasm (`test/blend.rs`) | 7 | `cargo test -p parallax blend` |
| Every error code (`test/errors.rs`) | 1, covering all 13 codes | `cargo test -p parallax errors` |
| Arena | 4, plus 1 on the compiled contracts | `cargo test -p arena`, then `-- --ignored` after a build |
| Client: guard port, ScVal and sending | 26 | `npm test -w packages/parallax-js` |
| Client against the compiled contract's interface | 27 | `npm test -w packages/parallax-js interface` |
| Keeper | 4 | `npm test -w services/keeper` |

What the contract tests cover:

- **Every verdict:** median with mixed decimals, even counts, stale sources,
  per-source staleness, no quorum, one poisoned source dropped, the `Refuse`
  policy, no two agreeing, zero and negative prices, future timestamps, a
  failing source, missing feeds, unknown assets, overflow.
- **Baseline:** rate limit, needing every source to agree, refusing a coordinated
  jump, a majority failing to move it, a disputed baseline never expiring, no
  baseline yet, walking it slowly when all agree, replacing an old one, turning
  the check off.
- **SEP-40 compatibility:** Stellar assets addressed the way Blend asks for
  them.
- **Admin:** constructor validation, admin-only `add_asset`, source validation,
  the timelock, cancel, proposal validation, source changes resetting the
  baseline, removing assets, changing the admin and timelock, the asset limit.
- **The February replay:** the single-feed pool is drained; the Parallax pool
  holds; with two poisoned feeds the baseline pauses the pool; with stale feeds
  the pool pauses.
- **The same replay against Blend's own pool:** `test/blend.rs` deploys Blend's
  published pool, pool factory, backstop, emitter and Comet wasm (in
  `vendor/blend`, hashes checked against Blend's testnet deployment), sets up a
  pool on one feed and one on Parallax, and runs the attack. The pool on one
  feed lends out 950,000 of its 1,000,000 DUSDC; the pool on Parallax refuses
  the same borrow with Blend's own health-factor error and still allows an
  honest one; with two feeds pushed, borrowing, withdrawing collateral and
  liquidating all stop and repaying still works. Two feeds that keep lying for a
  week get nothing; two that stay inside the 20% limit can't leave bad debt; and
  all three lying together is shown as the limit it is.

The client tests check the TypeScript port against the same cases, so the app's
simulations match the contract.

## 6. What runs on testnet

The current deployment is in [`deployments/testnet.json`](deployments/testnet.json)
and the README's "Deployed on testnet" table. On 17 December 2026 the deploy
stored a baseline for BTC, ETH, XLM and native XLM by its token contract from
agreeing oracles. Both replays recorded the single-feed pool being drained, the
guarded borrow failing on the ledger, and the baseline refusal pausing the
guarded pool. The Blend replay also recorded two patient feeds failing to store
$1.25 as the new baseline. The arena was deployed in the same run. The guard from
14 December still exists with the old rules, because Parallax has no upgrade
function; nothing points at it any more.

| Part | State |
|---|---|
| Guard contract, all checks, timelock | Built, tested, deployed to testnet |
| Reflector, RedStone, Chainlink reads | Live on testnet |
| Keeper | Running every 15 minutes from GitHub Actions |
| Attack replay | Recorded on testnet with demo feeds and demo tokens that have no value |
| Web app | Reads the live guard; demo data only when nothing is reachable, and labelled |
| Chainlink coverage | Only BTC/USD exists on Stellar testnet today |
| Pyth | Planned; it needs a different, pull-based reader (see `docs/oracles.md`) |
| Third-party audit | Not done; see `AUDIT.md` for the internal review |

## 7. Known limitations

- Parallax trusts that its sources are independent. Three feeds that all read
  the same exchange are one source in practice; choosing sources is the
  deployer's job (`docs/oracles.md` lists what exists).
- If every source lies together, Parallax only slows them down: 20% per five
  minutes, more than two hours for a February-sized lie.
- The baseline moves only when every source agrees, so a source that dies for
  good freezes it until the admin replaces that source (AUDIT F-15).
- Following a real move depends on someone calling `checkpoint`. If nobody does for
  longer than `baseline_max_age` and every source agrees, the jump check is
  skipped until the next checkpoint.
- After a real, fast market move larger than `max_jump_bps`, Parallax refuses
  until the baseline has walked to the new price, about one `resolution` per
  20% step. That is the trade it makes for safety.
- `price(asset, timestamp)` and `prices(asset, n)` return only the latest
  value, because Parallax keeps no history.
- Chainlink decimals can't be read on chain, so they are taken from the source
  settings when an asset is added.
- An asset needs at least two sources. A long-tail token that only one oracle
  prices can't be guarded until a second source exists.
- In a Blend pool, a refusal pauses borrows, collateral withdrawals and
  liquidations for that asset; repaying still works (AUDIT F-11).
- A Blend pool's oracle is fixed when the pool is created, so existing pools
  can't switch to Parallax; new pools can.
- Testnet oracles publish testnet prices, which can drift from market prices.

## 8. Path to mainnet

1. An external audit of `contracts/parallax`.
2. A mainnet deployment over Reflector, RedStone and Chainlink with sources the
   integrating pool chooses, and a timelock of at least a day.
3. A keeper hosted by the integrating team, with the GitHub Action as a backup.
4. Pyth as a fourth source, with a pull step in the keeper and a verifier read in the guard.
5. Publishing the client to npm.
