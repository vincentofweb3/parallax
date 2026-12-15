# Parallax

[![CI](https://github.com/vincentofweb3/parallax/actions/workflows/ci.yml/badge.svg)](https://github.com/vincentofweb3/parallax/actions/workflows/ci.yml)
[![Deploy to testnet](https://github.com/vincentofweb3/parallax/actions/workflows/deploy-testnet.yml/badge.svg)](https://github.com/vincentofweb3/parallax/actions/workflows/deploy-testnet.yml)
[![Keeper](https://github.com/vincentofweb3/parallax/actions/workflows/keeper.yml/badge.svg)](https://github.com/vincentofweb3/parallax/actions/workflows/keeper.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0f8b7a.svg)](LICENSE)
[![Network: Stellar testnet](https://img.shields.io/badge/network-testnet-0f8b7a.svg)](https://stellar.expert/explorer/testnet/contract/CBDGGM2QKS7WFJUJ3LMNKMOHNVEKGT7XTFNIST4YWULI3OLHZNDWAK3Q)

**Live app: [parallax-2neb.vercel.app](https://parallax-2neb.vercel.app/)** · reads the real
contracts on Stellar testnet from your browser, no wallet needed.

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

## Judges guide

Ten minutes is enough to see all of it. Everything below runs against contracts
that are live on Stellar testnet.

**Parallax in three sentences.** A lending pool needs a price to decide how much
someone may borrow. If that one price is pushed, the pool lends against a fake
number, which is how a Stellar pool lost about $10.2M in February. Parallax asks
three independent oracles instead of one, takes the middle answer, and gives
**no price at all** when they disagree, go stale or jump too far, so the pool
pauses instead of being drained.

### A walk through the app

| Stop | Open | What to look at |
|---|---|---|
| 1 | [Overview](https://parallax-2neb.vercel.app/#/) | The eight-second loop shows the attack side by side: the pool on one feed empties, the pool on Parallax keeps every token. |
| 2 | [Live feeds](https://parallax-2neb.vercel.app/#/feeds) | Real prices from Reflector, RedStone and Chainlink right now, each source's age and distance from the median, and the four checks the contract ran. Press **Push RedStone 6% off** or **Let Chainlink go stale** to watch the guard react (a simulation in the page; it never touches the contract). |
| 3 | [Attack replay](https://parallax-2neb.vercel.app/#/replay) | The February attack, rebuilt on testnet in eleven steps. Every step links to its real transaction, so you can check each claim on stellar.expert. Watch step 7 (the pushed feed is dropped) and step 10 (two pushed feeds are still refused). |
| 4 | [Integrate](https://parallax-2neb.vercel.app/#/integrate) | How a pool switches: one oracle address, no code changes. Press **Use Blend's testnet pool** under *Check a pool* to read a real Blend pool and see which oracle it trusts. |
| 5 | [Docs](https://parallax-2neb.vercel.app/#/docs) | The exact rules, thresholds and events, plus an honest list of what's built and what's demo. |

The moon or sun button at the top right switches dark and light mode.

### What to know

- **It's one drop-in address.** Parallax speaks SEP-40, the oracle interface
  Blend pools already call, so a pool uses it by setting one address when it is
  created.
- **Five checks on every read:** read every source, normalise, drop stale reads,
  take the median, then check the spread and the jump from a stored baseline.
  Fail any of them and the answer is "no price", with an on-chain event that
  says why.
- **One bad feed is ignored; two bad feeds are refused.** A single pushed feed
  sits far from the median and is dropped. If two are pushed together, the
  100x jump from the stored baseline stops it.
- **Nobody can quietly change it.** Settings change only after a 24-hour
  timelock that anyone can see on chain, and there is no upgrade function.
- **What's real and what's demo.** The guard and its reads of Reflector,
  RedStone and Chainlink are live on testnet. The attack replay uses demo feeds
  and demo tokens with no value, because you can't push a real oracle. There is
  no third-party audit yet; [`AUDIT.md`](AUDIT.md) is our own review.

### Where the code is

| Look at | For |
|---|---|
| [`contracts/parallax/src`](contracts/parallax/src) | The guard: the checks, the three oracle readers, the timelock |
| [`contracts/parallax/src/test.rs`](contracts/parallax/src/test.rs) | 36 of the 41 guard tests, including the attack replay (`cargo test replay`); the other 5 are in `math.rs` |
| [`deployments/testnet.json`](deployments/testnet.json) | Every contract address and transaction hash |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | How the pieces fit, with a diagram |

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
| `max_age` | 600 s | A source older than this is stale, unless the source sets its own limit |
| `max_spread_bps` | 200 (2%) | Distance from the median that makes a source an outlier |
| `min_quorum` | 2 | Fresh, agreeing sources needed to answer |
| `outlier_policy` | `Drop` | Ignore one outlier if the rest agree; refuse only when no quorum agrees |
| `max_jump_bps` | 2000 (20%) | Largest move allowed from the stored baseline |
| `baseline_max_age` | 86 400 s | A baseline older than this is not enforced and may be replaced outright |
| timelock | 86 400 s | Wait before any admin change applies |
| resolution | 300 s | SEP-40 resolution; also the minimum gap between checkpoints |

**Per-source staleness:** Reflector writes every five minutes, but RedStone
and Chainlink push a new price only when it moves past a deviation threshold,
and otherwise on a heartbeat of hours. Each `Source` therefore carries its own
`max_age` (0 means the guard's). On testnet the deploy script gives RedStone
and Chainlink a day plus ten minutes; a feed that froze inside that window and
disagrees with the others is still dropped by the spread check.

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
  parallax/       The guard (Rust, soroban-sdk 30). 41 tests incl. the attack replay.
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
docs/             Oracle addresses and where each was checked.
```

| Document | What's in it |
|---|---|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Components, how one read flows, storage, limits, verdicts, errors, who can call what, deployment |
| [`IMPLEMENTATION.md`](IMPLEMENTATION.md) | Goals, design decisions and trade-offs, each component, tests, what runs on testnet, limitations, path to mainnet |
| [`AUDIT.md`](AUDIT.md) | Internal security review: properties, threat model, findings and their status, checks run |
| [`SECURITY.md`](SECURITY.md) | How to report a vulnerability |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Setup, the checks every change passes, rules for changes |
| [`CHANGELOG.md`](CHANGELOG.md) | What changed in each version |
| [`docs/oracles.md`](docs/oracles.md) | Oracle contract addresses on testnet and mainnet, with sources |

### What's live and what's demo

| Part | State |
|---|---|
| Guard contract, all checks, timelock | Built and tested (41 tests) |
| Reads of Reflector, RedStone, Chainlink | Live on testnet (see the addresses below) |
| Attack replay | Runs on testnet with demo feeds and demo tokens (DUSTRY, DUSDC) that have no value |
| Web app | Reads the deployed guard over RPC; falls back to clearly labelled demo data when nothing is deployed or RPC is unreachable |
| Chainlink coverage | Only BTC/USD exists on Stellar testnet today |
| Security review | Internal review in [`AUDIT.md`](AUDIT.md); no third-party audit yet |
| Registry listing | Not done |

## How to run

**The web app, one command** (Node 22.12+), or use the [live app](https://parallax-2neb.vercel.app/):

```bash
npm install && npm run dev
```

Open the address Vite prints. Without a deployment it shows demo data, labelled
as such. With `deployments/testnet.json` present it reads the real contracts.

**Host the web app on Vercel:** import this repository in Vercel. Either root
directory works: leave it as the repository root, which uses `vercel.json`, or
set it to `app`, which uses `app/vercel.json`. Both set the install and build
commands and the output folder, so there is nothing else to fill in. The app is
static and reads testnet straight from the browser; set `VITE_KEEPER_URL` only
if you run the keeper somewhere public.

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
Deployed 2026-12-14 from a throwaway key by the **Deploy to testnet** workflow.

| Contract | Address |
|---|---|
| Parallax, live feeds (BTC, ETH, XLM, and XLM by token) | [`CBDGGM2QKS7WFJUJ3LMNKMOHNVEKGT7XTFNIST4YWULI3OLHZNDWAK3Q`](https://stellar.expert/explorer/testnet/contract/CBDGGM2QKS7WFJUJ3LMNKMOHNVEKGT7XTFNIST4YWULI3OLHZNDWAK3Q) |
| Parallax, attack replay | [`CBOJEHAZ5WW7HNG3KRC6KJNXXZPF6OV3L6G5U52XEYPEN2LVDLEA3RP5`](https://stellar.expert/explorer/testnet/contract/CBOJEHAZ5WW7HNG3KRC6KJNXXZPF6OV3L6G5U52XEYPEN2LVDLEA3RP5) |
| Pool A, one feed (`mini-lend`) | [`CAHUDHA2E2X25XTAMNTMDPA7LSVBRUDD5XBHG3GXC37HZPB34YH7O6QJ`](https://stellar.expert/explorer/testnet/contract/CAHUDHA2E2X25XTAMNTMDPA7LSVBRUDD5XBHG3GXC37HZPB34YH7O6QJ) |
| Pool B, on Parallax (`mini-lend`) | [`CB4RDBRRLMT4ENTDJGPUJI7SGGQUOZX3PPECPLYXJ3AZNB2DIPHLLFD3`](https://stellar.expert/explorer/testnet/contract/CB4RDBRRLMT4ENTDJGPUJI7SGGQUOZX3PPECPLYXJ3AZNB2DIPHLLFD3) |
| Demo feed `thin_dex` (`mock-oracle`) | [`CDTBMXID5A3BGQMOGKOQSRBESG3UILFQ46I5GEZN6SUTFNF5RTCPLHC6`](https://stellar.expert/explorer/testnet/contract/CDTBMXID5A3BGQMOGKOQSRBESG3UILFQ46I5GEZN6SUTFNF5RTCPLHC6) |
| Demo feed `feed_b` (`mock-oracle`) | [`CDBQDB7IUGJQKV2LIC5RD3KM4MMBFVDNGJIAWHZYC4CMPKN5ZYK6J4VN`](https://stellar.expert/explorer/testnet/contract/CDBQDB7IUGJQKV2LIC5RD3KM4MMBFVDNGJIAWHZYC4CMPKN5ZYK6J4VN) |
| Demo feed `feed_c` (`mock-oracle`) | [`CAWM5RE6OMUBBZRK2GWMFV4VLLGPNUKLJ46GCQ4ST3W4JR5KPUIBL4NU`](https://stellar.expert/explorer/testnet/contract/CAWM5RE6OMUBBZRK2GWMFV4VLLGPNUKLJ46GCQ4ST3W4JR5KPUIBL4NU) |
| Demo token DUSTRY | [`CALO5MMJD4KSMSXULBQ3TVKFWETGHLFB2QBJ3RRKKSHB7GRPMKQRE4PJ`](https://stellar.expert/explorer/testnet/contract/CALO5MMJD4KSMSXULBQ3TVKFWETGHLFB2QBJ3RRKKSHB7GRPMKQRE4PJ) |
| Demo token DUSDC | [`CC3NZX3WFDL4JUQ5W6I4FTHQGKXA5MQH3V6QWET74U5Z7OXPC2QYUK3H`](https://stellar.expert/explorer/testnet/contract/CC3NZX3WFDL4JUQ5W6I4FTHQGKXA5MQH3V6QWET74U5Z7OXPC2QYUK3H) |

Wasm hashes: `parallax` `fdb62cfbbde9…`, `mock_oracle` `0f79f22e4a1a…`, `mini_lend` `9c186861ce99…`.

### Attack replay transactions

| Step | Result |
|---|---|
| All three feeds report DUSTRY at $1.06 | [tx](https://stellar.expert/explorer/testnet/tx/860f529aa517cce859c1421acbe26a9a6eebe7463ac34af2b50a1bb5f7f472f0) |
| Parallax stores a $1.06 baseline for DUSTRY | [tx](https://stellar.expert/explorer/testnet/tx/40ede08be5bb7a5eb89a9d68d5978e341bec4a146e47de989f7c29cf5de18998) |
| Lenders put 1,000,000 DUSDC in each pool | [tx](https://stellar.expert/explorer/testnet/tx/4e251f402cda1c7e5d3a19ed56db6c17cfaddf1c3576ae99ee49e396692c96ba) |
| The attacker locks 12,500 DUSTRY (about $13,250) in each pool | [tx](https://stellar.expert/explorer/testnet/tx/1f1f2fe8b969554311aa3541b14db0c3bc9e0d0102679ae14d038b98147cf2cf) |
| thin_dex reports DUSTRY at $107 | [tx](https://stellar.expert/explorer/testnet/tx/2aa3f3f46d9fddc34a78fed1222d81ed8eb3238b3a685cf837835caa597b4d9c) |
| Naive pool: attacker borrows all 1,000,000 DUSDC | [tx](https://stellar.expert/explorer/testnet/tx/777981ab1e129919c26398f84d3f11e171ba2ab7d29200a3b64bf3bc15bded6e) |
| Parallax drops thin_dex as an outlier and answers $1.06 | [tx](https://stellar.expert/explorer/testnet/tx/e77c62d87e3225017206b23f64454880315aa0131d2498221e5134945e1f62bd) |
| Guarded pool: the same borrow is refused | InsufficientCollateral (refused in simulation, no transaction) |
| Two of three feeds now say $107 | [tx](https://stellar.expert/explorer/testnet/tx/a2423642ba974e33bd2912067b65034f00e7ee4ddd5a34747f5c7887888c7b06) |
| Parallax refuses: a 100x jump from the $1.06 baseline | [tx](https://stellar.expert/explorer/testnet/tx/fe6eb9c10b73675073cd5eaac53c95483dfc21c03307e96a4cea820f377f67d8) |
| Guarded pool pauses borrowing | Error 1: OraclePriceUnavailable (no transaction) |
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

More in [`ARCHITECTURE.md`](ARCHITECTURE.md),
[`IMPLEMENTATION.md`](IMPLEMENTATION.md), [`AUDIT.md`](AUDIT.md),
[`docs/oracles.md`](docs/oracles.md) and, for coding agents,
[`AGENTS.md`](AGENTS.md) and [`SKILL.md`](SKILL.md).

## License

[MIT](LICENSE).

This is independent software, not affiliated with, sponsored or endorsed by the
Stellar Development Foundation.
