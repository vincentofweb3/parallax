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
are fresh and agree. It also remembers the last price **every** source agreed
on. If a majority of the sources ever lies together, they win the vote but can't
rewrite that memory, so Parallax gives no price, and the pool stops new borrows
instead of lending against a fake number.

**Don't take our word for it: [be the liar](https://parallax-2neb.vercel.app/#/liar).**
Push the feeds yourself and try to empty a pool, with real testnet transactions
and no wallet.

> This is independent software, not affiliated with, sponsored or endorsed by
> the Stellar Development Foundation. Parallax has not been audited; don't use it
> with real funds.

Built for **Stellar Hacks: Full Orbit**.

## Who it's for

**Teams creating a lending pool on Stellar**, above all pools that list thinner
assets such as tokenised treasuries. Blend fixes a pool's oracle for good when
the pool is created, so this is a choice they make once.

The need is easy to check. [Check a pool](https://parallax-2neb.vercel.app/#/integrate)
reads any Blend pool on mainnet and shows what stands behind its prices. On
17 December 2026:

- both pools in Blend's own
  [mainnet list](https://github.com/blend-capital/blend-utils/blob/main/mainnet.contracts.json)
  took their market prices from a **single** Reflector contract;
- USTRY, the token used in the February attack, is now priced on mainnet by
  **two** independent networks, Reflector ($1.0818) and RedStone ($1.0838). That
  is enough for a guard like Parallax to cover it.

## Evidence

Every claim below links to something you can check without running anything.
The dated list of checks is in [`docs/VERIFICATION.md`](docs/VERIFICATION.md).

| Claim | Proof |
|---|---|
| The guard is live on testnet and reads Reflector, RedStone and Chainlink | Contract [`CBDGGM…AK3Q`](https://stellar.expert/explorer/testnet/contract/CBDGGM2QKS7WFJUJ3LMNKMOHNVEKGT7XTFNIST4YWULI3OLHZNDWAK3Q), and the [live feeds page](https://parallax-2neb.vercel.app/#/feeds) reading it now |
| A Blend pool on one feed is drained by the February attack | Blend's own pool wasm (`a41fc53d…`, the hash Blend deployed on testnet): [950,000 DUSDC borrowed against $13,250 of collateral](https://stellar.expert/explorer/testnet/tx/7d1f9ccf175316038d51ad7c2c26656006fd8fe03afb7dda9d2110ea5bd38f5b) |
| The same Blend pool on Parallax refuses that borrow | [Parallax drops the pushed feed and answers $1.06](https://stellar.expert/explorer/testnet/tx/29993483d4b02a4f0fd91d0060a14d420262b23e32899e32a5b267ec89eaac65); the borrow fails with Blend's health-check error 1205; [an honest 9,000 DUSDC loan still works](https://stellar.expert/explorer/testnet/tx/331387f902402291a7a11f22147ef1ee17fa23acbaa1ded794ce0ac0b812bf08) |
| Two pushed feeds are still refused | [Refused: a 100x jump from the baseline](https://stellar.expert/explorer/testnet/tx/ad2229d0e29d7e92834c8d89c1175ee9ca7a502d79a712993be5fc5ec59e2ee3); borrowing stops and [repaying still works](https://stellar.expert/explorer/testnet/tx/212a02e19af5ccee448ed77be72ff562ad1ebbb84e16f997c92ee2d5300f8386) |
| The pool code tested is the code Blend deploys today | Blend's v2.1 pool factory on mainnet, [`CACUXR…63AL`](https://stellar.expert/explorer/public/contract/CACUXRNBUFV7BFPKUDLVJFQI6H7EHHNSJPOFJSCWJCYUUYMORM6C63AL), creates pools from wasm `a41fc53d…`, the same bytes as [`vendor/blend/pool.wasm`](vendor/blend) |
| Two liars can't win by waiting | `blend_pool_on_parallax_outlasts_two_liars_for_a_week` in [`blend.rs`](contracts/parallax/src/test/blend.rs): two feeds held at $107 for seven days, through 201 tries at a new baseline and a loan, get nothing from Blend's pool |
| It builds and its tests pass | [CI](https://github.com/vincentofweb3/parallax/actions/workflows/ci.yml): fmt, clippy, 51 guard tests, 5 arena tests, 1 mock test, 25 client tests, 4 keeper tests, typecheck and build |
| The deploys are reproducible | [Deploy to testnet](https://github.com/vincentofweb3/parallax/actions/workflows/deploy-testnet.yml) and [Blend replay on testnet](https://github.com/vincentofweb3/parallax/actions/workflows/blend-testnet.yml) run from a fresh throwaway key; every address is in [`deployments/testnet.json`](deployments/testnet.json) |

What is **not** proven: there is no third-party audit, nothing is on mainnet,
and the attack uses demo tokens with no value. See [What to know](#what-to-know).

![The live feeds page, reading the guard on testnet](docs/screenshots/feeds-light.png)

---

## Judges guide

Ten minutes is enough to see all of it. Everything below runs against contracts
that are live on Stellar testnet.

**Parallax in three sentences.** A lending pool needs a price to decide how much
someone may borrow. If that one price is pushed, the pool lends against a fake
number, which is how about $10.2M was drained from a Stellar pool in February. Parallax asks
three independent oracles instead of one, takes the middle answer, and gives
**no price at all** when they disagree, go stale, or jump too far from the last
price they all agreed on, so the pool pauses instead of being drained.

### A walk through the app

| Stop | Open | What to look at |
|---|---|---|
| 1 | [Overview](https://parallax-2neb.vercel.app/#/) | The eight-second loop shows the attack side by side: the pool on one feed empties, the pool on Parallax keeps every token. |
| 2 | [Be the liar](https://parallax-2neb.vercel.app/#/liar) | Attack it yourself. The page makes a throwaway testnet key and deploys a guard, three feeds and two pools just for you. Make one feed lie, then two, then try to make Parallax remember the lie. Every move is a transaction you can open. |
| 3 | [Live feeds](https://parallax-2neb.vercel.app/#/feeds) | Real prices from Reflector, RedStone and Chainlink right now, each source's age and distance from the median, and the four checks the contract ran. Press **Push RedStone 6% off** or **Let Chainlink go stale** to watch the guard react (a simulation in the page; it never touches the contract). |
| 4 | [Attack replay](https://parallax-2neb.vercel.app/#/replay) | The February attack, rebuilt on testnet in eleven steps. Every step links to its real transaction, so you can check each claim on stellar.expert. Watch step 7 (the pushed feed is dropped) and step 10 (two pushed feeds are still refused). Below the steps, the same attack runs on Blend's own pool contracts. |
| 5 | [Integrate](https://parallax-2neb.vercel.app/#/integrate) | How a new pool uses it: one oracle address at creation, no code changes. Press **YieldBlox pool** under *Check a pool* to read that pool on mainnet, see the one oracle it trusts, and see which of its tokens two networks price today. |
| 6 | [Docs](https://parallax-2neb.vercel.app/#/docs) | The exact rules, thresholds and events, plus an honest list of what's built and what's demo. |

The moon or sun button at the top right switches dark and light mode.

### What to know

- **It's one drop-in address.** Parallax speaks SEP-40, the oracle interface
  Blend pools already call, so a pool uses it by setting one address when it is
  created.
- **Five checks on every read:** read every source, normalise, drop stale reads,
  take the median, then check the spread and the jump from a stored baseline.
  Fail any of them and the answer is "no price", with an on-chain event that
  says why.
- **One liar is outvoted. Two liars are refused.** With three sources, a single
  pushed feed sits far from the median and is dropped. If two are pushed
  together they win the vote, but the jump from the stored baseline is too big.
  With only two sources there is nobody to outvote a liar, so any disagreement
  means no price. On testnet today BTC has three sources; ETH and XLM have two.
- **A majority can't rewrite the memory.** The baseline moves only when every
  source is fresh and agrees, so two liars can't walk it up in small steps or
  wait for it to expire.
- **The limit:** if every source lies together, nothing is left to contradict
  them. Parallax refuses the jump and lets the baseline follow at most 20% every
  five minutes, so a lie like February's needs at least two hours in the open,
  but it isn't stopped for good. The sources must be independent.
- **The cost:** if one source stays dead through a real move of more than 20%,
  the asset is refused until that source returns or the admin replaces it
  through the timelock.
- **Nobody can quietly change it.** Settings change only after a 24-hour
  timelock that anyone can see on chain, and there is no upgrade function.
- **A refusal pauses more than borrowing.** In a Blend pool, no price stops
  borrows, collateral withdrawals and liquidations for that asset until the
  sources agree again. Repaying still works. See F-11 in [`AUDIT.md`](AUDIT.md).
- **It needs two sources.** An asset that only one oracle prices can't be
  added, so Parallax can't guard a long-tail token until a second source
  exists. A Blend pool's oracle can't be changed after the pool is created, so
  only new pools can use Parallax.
- **Testnet prices aren't market prices.** The live feeds page shows what the
  oracles publish on testnet, which can drift from mainnet.
- **What's real and what's demo.** The guard and its reads of Reflector,
  RedStone and Chainlink are live on testnet. The attack replay uses demo feeds
  and demo tokens with no value, because you can't push a real oracle. There is
  no third-party audit yet; [`AUDIT.md`](AUDIT.md) is our own review.

### Where the code is

| Look at | For |
|---|---|
| [`contracts/parallax/src`](contracts/parallax/src) | The guard: the checks, the three oracle readers, the timelock |
| [`contracts/parallax/src/test.rs`](contracts/parallax/src/test.rs) | 39 of the 51 guard tests, including the attack replay (`cargo test replay`); 5 more are in `math.rs` |
| [`contracts/parallax/src/test/blend.rs`](contracts/parallax/src/test/blend.rs) | The same attack, and two patient liars, against Blend's own pool contracts (`cargo test blend`), using the wasm in [`vendor/blend`](vendor/blend) |
| [`contracts/arena/src`](contracts/arena/src) | The stage behind *Be the liar* |
| [`deployments/testnet.json`](deployments/testnet.json) | Every contract address and transaction hash |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | How the pieces fit, with a diagram |

---

## Why

On February 22, 2026, the YieldBlox pool on Blend priced USTRY from a single
Reflector feed that followed a thin DEX market. The feed went from about $1.05
to about $107, and the attacker borrowed against the inflated collateral. About
$10.2M was drained (61.2M XLM and 1.0M USDC); about 48M XLM, roughly $7.3M, was
later frozen on chain. The pool's lending code worked as written: it trusted one
feed, and its oracle wrapper only compared each price with the previous one.

Parallax makes the pool's oracle a committee. One pushed feed is dropped as an
outlier. Two feeds pushed together still fail the baseline check, however long
they keep it up. Stale feeds don't count. And none of this needs a change to the
pool's code: Blend pools take any SEP-40 oracle address when they're created.

The attack is replayed twice: against two small demo pools
(`contracts/parallax/src/test.rs`), and against **Blend's own pool contracts**,
using the wasm Blend publishes (`contracts/parallax/src/test/blend.rs`, and on
testnet by `scripts/blend-testnet.sh`). In both, the pool on one feed is
drained and the pool on Parallax refuses the same borrow.

### How it compares to Blend's oracle-aggregator

Blend publishes an [oracle-aggregator](https://github.com/blend-capital/oracle-aggregator)
that pools can put in front of an oracle. It is the closest thing to Parallax,
and it is a different design:

| | Blend oracle-aggregator | Parallax |
|---|---|---|
| Sources per asset | One | Two to eight, from different oracle networks |
| How a pushed price is caught | Compares each update with the one before (`max_dev`) | Drops it as an outlier against the median, then checks the jump from the last price every source agreed on |
| A price walked up over several updates | Each step can pass | The baseline doesn't move while any source disagrees, so the total move is capped at 20% |
| Stale data | One `max_age` per asset | Its own limit for each source |
| Status | Called an example, unaudited | Hackathon software, internal review only |

The February attack got past a check of the first kind: each update was
compared only with the one before.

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
   baseline, the last price every source agreed on, or `BaselineJump`. If no
   baseline is stored yet, every source must agree, or `NoBaseline`.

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
| `baseline_max_age` | 86 400 s | A baseline older than this gives way to a new price, but only if every source agrees on it |
| timelock | 86 400 s | Wait before any admin change applies |
| resolution | 300 s | SEP-40 resolution; also the minimum gap between checkpoints |

**Per-source staleness:** Reflector writes every five minutes, but RedStone
and Chainlink push a new price only when it moves past a deviation threshold,
and otherwise on a heartbeat of hours. Each `Source` therefore carries its own
`max_age` (0 means the guard's). On testnet the deploy script gives RedStone
and Chainlink 24 hours, which is also the most the guard accepts: a Blend pool
rejects any older price. A feed that froze inside that window and disagrees with
the others is still dropped by the spread check.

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
- `checkpoint(asset)` is permissionless and rate-limited, and works only when
  every configured source is fresh and agrees (`NotUnanimous` otherwise). While
  the old baseline is fresh, a new one may move it by at most `max_jump_bps`.

## What's here

```
contracts/
  parallax/       The guard (Rust, soroban-sdk 30). 51 tests, incl. the attack
                  replay against demo pools and against Blend's own pool.
  arena/          The stage behind "Be the liar": a private guard, three feeds
                  and two pools for each visitor.
  mock-oracle/    A SEP-40 feed you can set, for tests and the testnet replay.
  mini-lend/      A minimal lending pool that borrows against a SEP-40 price.
packages/
  parallax-js/    @parallax-oracle/client: typed TS client, event decoding,
                  network constants and a port of the guard logic.
services/
  keeper/         Calls checkpoint() on schedule and keeps refusal/outlier events.
app/              The web app (React + Vite): overview, Be the liar, live feeds,
                  attack replay, integration guide and mainnet pool checker, docs.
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
| [`docs/VERIFICATION.md`](docs/VERIFICATION.md) | Dated checks with links to each run and transaction |
| [`docs/DEMO.md`](docs/DEMO.md) | The demo film, shot by shot |

### What's live and what's demo

| Part | State |
|---|---|
| Guard contract, all checks, timelock | Built and tested (51 tests) |
| Reads of Reflector, RedStone, Chainlink | Live on testnet (see the addresses below) |
| Attack replay | Runs on testnet with demo feeds and demo tokens (DUSTRY, DUSDC) that have no value. Refused loans are recorded as failed transactions |
| Be the liar | Real testnet transactions with the same demo tokens. Its guard accepts a baseline every 5 seconds instead of every 5 minutes, which favours the attacker |
| Check a pool | Reads real pools and oracles on mainnet and testnet. Parallax itself is on testnet only |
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

**Deploy to testnet, one command** (needs the Stellar CLI 30+, `jq`, Python 3
and Rust with the `wasm32v1-none` target):

```bash
./scripts/deploy-testnet.sh
```

It builds the contracts, funds a throwaway testnet key with Friendbot, deploys a
guard over the real testnet feeds (BTC, ETH, XLM by ticker, and native XLM by its
token contract the way a Blend pool asks), replays the February attack against
two demo pools and two Blend pools, deploys the arena, and writes every address
and transaction hash to `deployments/testnet.json`. The same thing runs from the **Deploy to testnet**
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

### Blend replay on testnet

Recorded 2026-12-16 by the **Blend replay on testnet** workflow, from a fresh
throwaway key. Both pools are built from Blend's published pool contracts
([`vendor/blend`](vendor/blend), hashes checked against Blend's own testnet
deployment) with demo tokens DUSTRY, DUSDC and DBLND that have no value.

![The Blend replay on the app's attack replay page](docs/screenshots/replay-blend.png)

| Contract | Address |
|---|---|
| Blend pool on `thin_dex` alone | [`CAP32SX5VLGW4M2E476UIZLBETCEA4AYDZVNZIPC37MH3GQHG7ESXP6L`](https://stellar.expert/explorer/testnet/contract/CAP32SX5VLGW4M2E476UIZLBETCEA4AYDZVNZIPC37MH3GQHG7ESXP6L) |
| Blend pool on Parallax | [`CDHC2RMTMR5YHIXKD4PQZE2DRYJZJDAWEXJLEWRH46TUYNCF7DSERY4P`](https://stellar.expert/explorer/testnet/contract/CDHC2RMTMR5YHIXKD4PQZE2DRYJZJDAWEXJLEWRH46TUYNCF7DSERY4P) |
| Parallax for this replay | [`CDG7LIWZQ7TGL72LEDFATDGB7HLRLLUBNZCYRAX4YQYJMEC5KB7JGET7`](https://stellar.expert/explorer/testnet/contract/CDG7LIWZQ7TGL72LEDFATDGB7HLRLLUBNZCYRAX4YQYJMEC5KB7JGET7) |
| Blend pool factory | [`CBBZPECZFEQSTGNU466HDVKKF2Q6JVM3HJ34HG35QPEDXHOUBFZK42E2`](https://stellar.expert/explorer/testnet/contract/CBBZPECZFEQSTGNU466HDVKKF2Q6JVM3HJ34HG35QPEDXHOUBFZK42E2) |
| Blend backstop | [`CBYJAA6WNOIECAOPGFEANRPFQO22G2ZU5EDMIM3CLRHP5GNR3ETGPKDB`](https://stellar.expert/explorer/testnet/contract/CBYJAA6WNOIECAOPGFEANRPFQO22G2ZU5EDMIM3CLRHP5GNR3ETGPKDB) |

| Step | Result |
|---|---|
| All three feeds report DUSTRY at $1.06 and DUSDC at $1 | [tx](https://stellar.expert/explorer/testnet/tx/2b59d167bb73548e38192f2d71237b2dabec96232fbb46cadae10c85f1322472) |
| Parallax stores a $1.06 baseline for DUSTRY | [tx](https://stellar.expert/explorer/testnet/tx/748f94d03a44261e6501b92c6730ce1307efd542ca18c96b072a37f58745b857) |
| Blend's backstop and pool factory are deployed | [tx](https://stellar.expert/explorer/testnet/tx/60ad916005039a3f54f895e44ac55cbd3199613eeec40e97b5ba5e03d38a9a84) |
| Blend pool on thin_dex alone is created and switched on | [tx](https://stellar.expert/explorer/testnet/tx/9134816d212fce0b165b8596d8bace32466d4046b4106f406d80c6ef9f6e2c52) |
| Blend pool on Parallax is created and switched on | [tx](https://stellar.expert/explorer/testnet/tx/e637d78a2ffa612ca878b456daae16b85617ecc78cb1fb74c643a12134ceaaa7) |
| Lenders put 1,000,000 DUSDC in each pool | [tx](https://stellar.expert/explorer/testnet/tx/3954d38d20deb912f8c3713ed57550fc1cd2b0fa0a881c3da844db71a921a77a) |
| The attacker posts 12,500 DUSTRY (about $13,250) in each pool | [tx](https://stellar.expert/explorer/testnet/tx/d5c492c83e787fad6bb24eaa5166110e3ec328d8549266b45b5a3b93fc069742) |
| thin_dex reports DUSTRY at $107 | [tx](https://stellar.expert/explorer/testnet/tx/b4981fed0b377d419c359461afbe7226339dc979e6a847d1f2da746aac45725b) |
| Blend pool on one feed: the attacker borrows 950,000 DUSDC | [tx](https://stellar.expert/explorer/testnet/tx/7d1f9ccf175316038d51ad7c2c26656006fd8fe03afb7dda9d2110ea5bd38f5b) |
| Parallax drops thin_dex as an outlier and answers $1.06 | [tx](https://stellar.expert/explorer/testnet/tx/29993483d4b02a4f0fd91d0060a14d420262b23e32899e32a5b267ec89eaac65) |
| Blend pool on Parallax: the same borrow is refused | Blend error 1205, health check failed (refused in simulation, no transaction) |
| Blend pool on Parallax: an honest 9,000 DUSDC loan goes through | [tx](https://stellar.expert/explorer/testnet/tx/331387f902402291a7a11f22147ef1ee17fa23acbaa1ded794ce0ac0b812bf08) |
| Two of three feeds now say $107 | [tx](https://stellar.expert/explorer/testnet/tx/b01f50e1ae85518282e0c41524e2ba2ab79536d66c0d9e4d53474d6bb3b541c4) |
| Parallax refuses: a 100x jump from the $1.06 baseline | [tx](https://stellar.expert/explorer/testnet/tx/ad2229d0e29d7e92834c8d89c1175ee9ca7a502d79a712993be5fc5ec59e2ee3) |
| Blend pool on Parallax stops borrowing while there's no price | Result: trap (no transaction) |
| Repaying still works without a price: 1,000 DUSDC repaid | [tx](https://stellar.expert/explorer/testnet/tx/212a02e19af5ccee448ed77be72ff562ad1ebbb84e16f997c92ee2d5300f8386) |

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
