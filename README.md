# Parallax

**A price guard for Stellar lending pools.** Parallax is a Soroban contract that
sits between a lending pool and several price oracles. It speaks SEP-40, so a
pool calls it exactly as it would call a single oracle, but behind that one call
it reads Reflector, RedStone and Chainlink and only answers when enough of them
are fresh and agree. When they don't, it gives no price, and the pool stops new
borrows instead of lending against a fake number.

> This is independent software, not affiliated with, sponsored or endorsed by
> the Stellar Development Foundation. Parallax has not been audited; don't use it
> with real funds.

Built for **Stellar Hacks: Full Orbit**.

---

## Why

On February 22, 2026, a Blend pool priced USTRY from a single oracle feed that
followed a thin DEX market. The feed went from $1.06 to about $107, the attacker
borrowed against the inflated collateral, and the pool lost about $10.2M. Nothing
was wrong with the pool's code: it trusted one feed.

Parallax makes the pool's oracle a committee. One pushed feed is dropped as an
outlier. Two feeds pushed together still fail the baseline check. Stale feeds
don't count. And none of this needs a change to the pool: Blend pools take any
SEP-40 oracle address when they're created.

`contracts/parallax/src/test.rs` replays the attack against two demo pools: the
pool on one feed is drained, the pool on Parallax keeps every token.

## How a read works

1. **Read every source** through its own interface: SEP-40 `lastprice`
   (Reflector), the RedStone price adapter, or the Chainlink Data Feeds proxy.
2. **Normalise** prices to 7 decimals and timestamps to Unix seconds. Zero,
   negative or future-dated prices are invalid.
3. **Drop stale reads.** At least `min_quorum` fresh sources must remain, or
   the verdict is `NoQuorum`.
4. **Take the median** and measure each source's distance from it.
5. **Outliers:** with the default `Drop` policy, a source further than the
   spread limit is ignored if a quorum still agrees; otherwise `Disagreement`.
   With `Refuse`, any outlier refuses.
6. **Baseline check:** the answer may not jump more than `max_jump_bps` from the
   last stored baseline (if that baseline is recent), or `BaselineJump`.

`lastprice()` returns `None` on any refusal and emits a `refused` event.
`check()` runs the same logic and returns a full report with every reading, for
dashboards.

### Defaults and the disagreement policy

| Setting | Default | Meaning |
|---|---|---|
| `max_age` | 600 s | A source older than this is stale |
| `max_spread_bps` | 200 (2%) | Distance from the median that makes a source an outlier |
| `min_quorum` | 2 | Fresh, agreeing sources needed to answer |
| `outlier_policy` | `Drop` | Ignore one outlier if the rest agree; refuse only when no quorum agrees |
| `max_jump_bps` | 2000 (20%) | Largest move allowed from the stored baseline |
| `baseline_max_age` | 86 400 s | A baseline older than this is not enforced and may be replaced outright |
| timelock | 86 400 s | Wait before any admin change applies |
| resolution | 300 s | SEP-40 resolution; also the minimum gap between checkpoints |

**Why `Drop` by default:** with three sources, refusing on any single outlier
would pause pools every time one provider hiccups, and the attack it defends
against (one thin feed pushed) is exactly the case where the other two still
agree. `Refuse` is available for pools that prefer to pause. Both are a
timelocked setting.

### Admin and safety

- `add_asset` is immediate but only for an asset that isn't guarded yet.
- Every other change (settings, an asset's sources, removing an asset, the
  admin, the timelock) goes through `propose` → wait the timelock → `execute`
  (anyone can execute), and the admin can `cancel`.
- No upgrade function. New code means a new contract that pools opt into.
- `checkpoint(asset)` is permissionless and rate-limited; while the old
  baseline is fresh, a new one may move it by at most `max_jump_bps`.

## What's here

```
contracts/
  parallax/       The guard (Rust, soroban-sdk 30). 40 tests incl. the attack replay.
  mock-oracle/    A SEP-40 feed you can set, for tests and the testnet replay.
  mini-lend/      A minimal lending pool that borrows against a SEP-40 price.
packages/
  parallax-js/    @parallax-oracle/client: typed TS client, event decoding,
                  network constants and a port of the guard logic.
services/
  keeper/         Calls checkpoint() on schedule and keeps refusal/outlier events.
app/              The web app (React + Vite): overview, live feeds dashboard,
                  attack replay, integration guide, docs. Animated light/dark mode.
scripts/          Testnet deploy and attack replay.
deployments/      testnet.json, written by the deploy script.
docs/             Architecture and oracle sources.
```

### What's live and what's demo

| Part | State |
|---|---|
| Guard contract, all checks, timelock | Built and tested (40 tests) |
| Reads of Reflector, RedStone, Chainlink | Built; live on testnet after the deploy below |
| Attack replay | Runs on testnet with demo feeds and demo tokens (DUSTRY, DUSDC) that have no value |
| Web app | Reads the deployed guard over RPC; falls back to clearly labelled demo data when nothing is deployed or RPC is unreachable |
| Chainlink coverage | Only BTC/USD exists on Stellar testnet today |
| Registry listing, audit | Not done |

## How to run

**The web app, one command** (Node 22.12+):

```bash
npm install && npm run dev
```

Open the address Vite prints. Without a deployment it shows demo data, labelled
as such. With `deployments/testnet.json` present it reads the real contracts.

**Deploy to testnet, one command** (needs the Stellar CLI, `jq` and Rust with
the `wasm32v1-none` target):

```bash
./scripts/deploy-testnet.sh
```

It builds the contracts, funds a throwaway testnet key with Friendbot, deploys a
guard over the real testnet feeds (BTC, ETH, XLM by ticker, and native XLM by its
token contract the way a Blend pool asks), replays the February attack against
two demo pools, and writes every address and transaction hash to
`deployments/testnet.json`. The same thing runs from the **Deploy to testnet**
GitHub Action.

**Tests:**

```bash
cargo test --workspace          # contracts, incl. `cargo test replay`
npm test                        # client and keeper
```

**Keeper:**

```bash
npm run build && npm run keeper # serves /health, /status, /events on :8787
```

Settings for all of these are in [`.env.example`](.env.example).

## Deployed on testnet

The deploy writes [`deployments/testnet.json`](deployments/testnet.json); the
Actions run summary lists the same contracts and links each replay transaction
on stellar.expert. The docs page in the app shows them too.

<!-- deployment:start -->
_Filled in after the first testnet deploy._
<!-- deployment:end -->

## Use it from a pool

A Blend pool's oracle is fixed when the pool is created, so point a new pool at
Parallax:

```bash
stellar contract invoke --id <POOL_FACTORY> --source <you> --network testnet -- \
  deploy --admin <you> --name "My pool" --salt <32 bytes hex> \
  --oracle <PARALLAX_CONTRACT_ID> \
  --backstop_take_rate 1000000 --max_positions 4 --min_collateral 0
```

From Rust, call it with any SEP-40 client. From TypeScript:

```ts
import { ParallaxClient, TESTNET, stellarAsset } from "@parallax-oracle/client";

const px = new ParallaxClient(PARALLAX_ID, TESTNET);
const price = await px.lastprice(stellarAsset(TOKEN_ID)); // null when refused
const report = await px.check(stellarAsset(TOKEN_ID));    // every reading and why
```

More in [`docs/architecture.md`](docs/architecture.md),
[`docs/oracles.md`](docs/oracles.md) and, for coding agents,
[`AGENTS.md`](AGENTS.md) and [`SKILL.md`](SKILL.md).

## License

[MIT](LICENSE).

This is independent software, not affiliated with, sponsored or endorsed by the
Stellar Development Foundation.
