# Parallax

[![CI](https://github.com/vincentofweb3/parallax/actions/workflows/ci.yml/badge.svg)](https://github.com/vincentofweb3/parallax/actions/workflows/ci.yml)
[![Deploy to testnet](https://github.com/vincentofweb3/parallax/actions/workflows/deploy-testnet.yml/badge.svg)](https://github.com/vincentofweb3/parallax/actions/workflows/deploy-testnet.yml)
[![Keeper](https://github.com/vincentofweb3/parallax/actions/workflows/keeper.yml/badge.svg)](https://github.com/vincentofweb3/parallax/actions/workflows/keeper.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0f8b7a.svg)](LICENSE)
[![Network: Stellar testnet](https://img.shields.io/badge/network-testnet-0f8b7a.svg)](https://stellar.expert/explorer/testnet/contract/CAWSKRNJEYAIORRKCX6FGCOFMLRUGWFVE54O2T7WR7JVC2HV5E3FWKOK)

**Live app: [parallax-2neb.vercel.app](https://parallax-2neb.vercel.app/)** · reads the real
contracts on Stellar testnet from your browser, no wallet needed.

**Demo film, 1 min 54 s: [Two can lie. It remembers.](https://youtu.be/vlDoqe1BPMQ)**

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

![Be the liar: two feeds say $107. The pool on one feed is empty, and the pool on Parallax still has everything](docs/screenshots/liar.png)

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
| The guard is live on testnet and reads Reflector, RedStone and Chainlink | Contract [`CAWSKR…WKOK`](https://stellar.expert/explorer/testnet/contract/CAWSKRNJEYAIORRKCX6FGCOFMLRUGWFVE54O2T7WR7JVC2HV5E3FWKOK), and the [live feeds page](https://parallax-2neb.vercel.app/#/feeds) reading it now |
| A Blend pool on one feed is drained by the February attack | Blend's own pool wasm (`a41fc53d…`, the hash Blend deployed on testnet): [950,000 DUSDC borrowed against $13,250 of collateral](https://stellar.expert/explorer/testnet/tx/ee4f93a0358c3d9387f2c1a04c4b66884ad212536e506bc0354a256fd0460a31) |
| The same Blend pool on Parallax refuses that borrow | [Parallax drops the pushed feed and answers $1.06](https://stellar.expert/explorer/testnet/tx/7d56c265a29796f8f20f9722c3ec6b8392d1cb645a63ece1fb4234529fb680ef); [the borrow fails on the ledger](https://stellar.expert/explorer/testnet/tx/55e988b41c17d7f99620b0d3e0b2ac29640e03cb79007abe234cb26a4529c1c7) with Blend's health-check error 1205; [an honest 9,000 DUSDC loan still works](https://stellar.expert/explorer/testnet/tx/fb8b5537206fe0beca95c47ad69dec55c384fef95a3f363cb3ae306804e62b77) |
| Two pushed feeds are still refused | [Refused: a 100x jump from the baseline](https://stellar.expert/explorer/testnet/tx/488d4ec2c9320446148b77b5da3c10262bec2bff29ce7b7038c7459e38e0f166); [the next borrow fails](https://stellar.expert/explorer/testnet/tx/952e90ba3352f88f0944c8976101ab45a2c274ac2d44e367dea6b848c9a049d7); [repaying still works](https://stellar.expert/explorer/testnet/tx/bdf1c45f72f59289c80a8dee85aab60270e1fc5c20bf34942dd1291879110e82) |
| The pool code tested is the code Blend deploys today | Blend's v2.1 pool factory on mainnet, [`CACUXR…63AL`](https://stellar.expert/explorer/public/contract/CACUXRNBUFV7BFPKUDLVJFQI6H7EHHNSJPOFJSCWJCYUUYMORM6C63AL), creates pools from wasm `a41fc53d…`, the same bytes as [`vendor/blend/pool.wasm`](vendor/blend) |
| Two liars can't win by waiting | On testnet: two feeds agree on $1.25 and [Parallax won't remember it](https://stellar.expert/explorer/testnet/tx/7dd7dd55bb37e9fc4860c1307b28516f96f2913e83e325764662a9404b54072a) (error 13, `NotUnanimous`). In a test, two feeds held at $107 for seven days, through 201 tries at a new baseline and a loan, get nothing from Blend's pool: `blend_pool_on_parallax_outlasts_two_liars_for_a_week` in [`blend.rs`](contracts/parallax/src/test/blend.rs) |
| You can attack it yourself | [Be the liar](https://parallax-2neb.vercel.app/#/liar) plays against contract [`CCCAZC…6G4J`](https://stellar.expert/explorer/testnet/contract/CCCAZCTIJ4U4VZEXVUFAJF63R7XFTHX6VDRUFTAXKSSWCX2OBEFI6G4J) with real testnet transactions and no wallet |
| It builds and its tests pass | [CI](https://github.com/vincentofweb3/parallax/actions/workflows/ci.yml): fmt, clippy, 52 guard tests, 5 arena tests, 1 mock test, 53 client tests, 4 keeper tests, typecheck and build |
| The guard on testnet runs the code in this repo | `stellar contract fetch` of `CAWSKR…WKOK` and `stellar contract build` of this repo both give SHA-256 `e07a2918…7b6b16`, the hash in [`deployments/testnet.json`](deployments/testnet.json). CI compares every build with it ([commands](docs/VERIFICATION.md#2026-12-21)) |
| The client matches the contract | [`interface.test.ts`](packages/parallax-js/test/interface.test.ts) checks every call the client makes, byte for byte, against the compiled contract's own interface, and decodes every result and event it can return. CI fails if the committed interface stops matching the build |
| The client you install is built from this repo | The [release file](https://github.com/vincentofweb3/parallax/releases/tag/client-v0.1.0) carries a GitHub build attestation naming the `Release client` workflow, commit `6d7e3a0` and [run 50848447585](https://github.com/vincentofweb3/parallax/actions/runs/50848447585). Check it with `gh attestation verify parallax-oracle-client-0.1.0.tgz --repo vincentofweb3/parallax` |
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
| 1 | [Overview](https://parallax-2neb.vercel.app/#/) | Three feeds are drawn by a chart recorder. Drag a pen to make its feed lie, then a second, and watch what Parallax answers. Below are the February attack rerun with a transaction for each result, one read worked through step by step, and how far each kind of lie gets. |
| 2 | [Be the liar](https://parallax-2neb.vercel.app/#/liar) | Attack it yourself. The page makes a throwaway testnet key and deploys a guard, three feeds and two pools just for you. Make one feed lie, then two, then try to make Parallax remember the lie. Every move is a transaction you can open. |
| 3 | [Live feeds](https://parallax-2neb.vercel.app/#/feeds) | Real prices from Reflector, RedStone and Chainlink right now, each source's age and distance from the median, and the four checks the contract ran. Press **Push RedStone 6% off** or **Let Chainlink go stale** to watch the guard react (a simulation in the page; it never touches the contract). |
| 4 | [Attack replay](https://parallax-2neb.vercel.app/#/replay) | The February attack, rebuilt on testnet in eleven steps. Every step links to its real transaction, so you can check each claim on stellar.expert. Watch step 7 (the pushed feed is dropped) and step 10 (two pushed feeds are still refused). Below the steps, the same attack runs on Blend's own pool contracts, followed by two patient liars who can't change what Parallax remembers. |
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
| [`contracts/parallax/src/test.rs`](contracts/parallax/src/test.rs) | 39 of the 52 guard tests, including the attack replay (`cargo test replay`); 5 more are in `math.rs` |
| [`contracts/parallax/src/test/errors.rs`](contracts/parallax/src/test/errors.rs) | Every error code made to happen once. What each one means: [`docs/ERRORS.md`](docs/ERRORS.md) |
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

### How it compares

Two contracts on Stellar already check a price before a pool acts on it:
Blend's [oracle-aggregator](https://github.com/blend-capital/oracle-aggregator)
and the price aggregator inside [XOXNO Lending](https://github.com/XOXNO/rs-lending-xlm).
Each takes a different approach from Parallax:

| | Blend's oracle-aggregator | XOXNO's price aggregator | Parallax |
|---|---|---|---|
| What it is | An example contract a Blend pool can put in front of an oracle | The price contract of XOXNO Lending, live on mainnet. It has [its own interface](https://github.com/XOXNO/rs-lending-xlm/blob/661779436652d652ae5e674b25bb73cc1d1dbad0/contracts/price-aggregator/src/lib.rs#L71-L90), not SEP-40, so a Blend pool can't call it | A SEP-40 oracle any pool can point at |
| Sources per asset | One | [One or two](https://github.com/XOXNO/rs-lending-xlm/blob/661779436652d652ae5e674b25bb73cc1d1dbad0/contracts/price-aggregator/src/engine.rs#L510-L550) | Two to eight, from different oracle networks |
| One source pushed | Caught only if one update moves more than `max_dev` from the one before | With two sources, [they disagree, so there's no price](https://github.com/XOXNO/rs-lending-xlm/blob/661779436652d652ae5e674b25bb73cc1d1dbad0/contracts/price-aggregator/src/engine.rs#L149-L175). With one, only the fixed price band below limits it | With three or more, outvoted: the others still give the price. With two, there's no price |
| Every source pushed together | Each step can pass | [Accepted at their midpoint](https://github.com/XOXNO/rs-lending-xlm/blob/661779436652d652ae5e674b25bb73cc1d1dbad0/contracts/price-aggregator/src/engine.rs#L426-L466) if they're within the asset's tolerance ([1.5% to 25%](https://github.com/XOXNO/rs-lending-xlm/blob/661779436652d652ae5e674b25bb73cc1d1dbad0/common/src/constants/shared.rs#L51-L60)) and inside its fixed price band | Refused beyond 20% of the last price every source agreed on. If they all keep lying, that price follows by at most 20% every five minutes |
| What it holds the price to | The previous update | A minimum and maximum price per asset, set by its owner. With one source the band can be [at most about ±10% wide](https://github.com/XOXNO/rs-lending-xlm/blob/661779436652d652ae5e674b25bb73cc1d1dbad0/common/src/oracle/observation.rs#L28) | The last price every source agreed on. It follows the market when they all agree, and stays put while any disagrees |
| Other checks | One `max_age` per asset | Needs [a smoothed (TWAP) source](https://github.com/XOXNO/rs-lending-xlm/blob/661779436652d652ae5e674b25bb73cc1d1dbad0/contracts/price-aggregator/src/validation.rs#L57-L66), and two sources [declared independent](https://github.com/XOXNO/rs-lending-xlm/blob/661779436652d652ae5e674b25bb73cc1d1dbad0/contracts/price-aggregator/src/validation.rs#L68-L95). Prices LP tokens | Its own staleness limit for each source |
| Who can change it | Its admin can add assets; existing ones can't be changed | Its owner, XOXNO's governance behind a timelock, can [change any setting and upgrade the code](https://github.com/XOXNO/rs-lending-xlm/blob/661779436652d652ae5e674b25bb73cc1d1dbad0/contracts/price-aggregator/src/lib.rs#L108-L139) | Every change except adding an asset waits 24 hours in public. No upgrade function |
| Status | Called an example, unaudited | Part of a protocol with an [outside audit](https://github.com/XOXNO/rs-lending-xlm#audits) (Runtime Verification, November 2026) | Hackathon software, internal review only |

The February attack got past a check of the first kind: each update was
compared only with the one before. XOXNO's aggregator would have stopped it
too, with a second source or a narrow band. The difference is what a lie is
measured against. XOXNO uses a band its governance sets and has to move when
the market really moves. Parallax uses the last price every source agreed on,
which follows the market without anyone setting it and doesn't move while
any source disagrees. XOXNO checks things Parallax doesn't: a smoothed
source, that its two sources are independent, and LP-token prices. XOXNO details are from its code at
commit `6617794`.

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
  parallax/       The guard (Rust, soroban-sdk 30). 52 tests, incl. the attack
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
scripts/          Testnet deploy, attack replay and the error-code check.
deployments/      testnet.json, written by the deploy script.
docs/             Oracle addresses, checks log, demo film notes, screenshots
                  and the product design.
```

| Document | What's in it |
|---|---|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Components, how one read flows, storage, limits, verdicts, errors, who can call what, deployment |
| [`IMPLEMENTATION.md`](IMPLEMENTATION.md) | Goals, design decisions and trade-offs, each component, tests, what runs on testnet, limitations, path to mainnet |
| [`AUDIT.md`](AUDIT.md) | Internal security review: properties, threat model, findings and their status, checks run |
| [`SECURITY.md`](SECURITY.md) | How to report a vulnerability |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Setup, the checks every change passes, rules for changes |
| [`CHANGELOG.md`](CHANGELOG.md) | What changed in each version |
| [`docs/ERRORS.md`](docs/ERRORS.md) | Every error code: what raises it, when, and what to do |
| [`docs/oracles.md`](docs/oracles.md) | Oracle contract addresses on testnet and mainnet, with sources |
| [`docs/VERIFICATION.md`](docs/VERIFICATION.md) | Dated checks with links to each run and transaction |
| [`docs/DEMO.md`](docs/DEMO.md) | The demo film, shot by shot. [Watch it on YouTube](https://youtu.be/vlDoqe1BPMQ) |
| [`docs/design/`](docs/design/README.md) | The product design: every page on desktop and phone, and the visual system, with mock data |

### What's live and what's demo

| Part | State |
|---|---|
| Guard contract, all checks, timelock | Built and tested (52 tests) |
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
Deployed 2026-12-17 from a throwaway key by the **Deploy to testnet** workflow.

| Contract | Address |
|---|---|
| Parallax, live feeds (BTC, ETH, XLM, and XLM by token) | [`CAWSKRNJEYAIORRKCX6FGCOFMLRUGWFVE54O2T7WR7JVC2HV5E3FWKOK`](https://stellar.expert/explorer/testnet/contract/CAWSKRNJEYAIORRKCX6FGCOFMLRUGWFVE54O2T7WR7JVC2HV5E3FWKOK) |
| Arena, behind *Be the liar* | [`CCCAZCTIJ4U4VZEXVUFAJF63R7XFTHX6VDRUFTAXKSSWCX2OBEFI6G4J`](https://stellar.expert/explorer/testnet/contract/CCCAZCTIJ4U4VZEXVUFAJF63R7XFTHX6VDRUFTAXKSSWCX2OBEFI6G4J) |
| Parallax, attack replay | [`CDSDTV6ESSKWYME6RYHYHML2VPVQCGO6F2UK3DS7FQCI4NWAXSS7QRNP`](https://stellar.expert/explorer/testnet/contract/CDSDTV6ESSKWYME6RYHYHML2VPVQCGO6F2UK3DS7FQCI4NWAXSS7QRNP) |
| Pool A, one feed (`mini-lend`) | [`CC3UAGF52HG3T75LEQAQDHWXZGQGLWEWWDGGRUGE4SPAZLGC6ZSZHAXE`](https://stellar.expert/explorer/testnet/contract/CC3UAGF52HG3T75LEQAQDHWXZGQGLWEWWDGGRUGE4SPAZLGC6ZSZHAXE) |
| Pool B, on Parallax (`mini-lend`) | [`CAIISVCYSJRJHM4F7HB4QIMAVVAJRRU4DFWESLHN3QVAGLNZJ7QCGZ2B`](https://stellar.expert/explorer/testnet/contract/CAIISVCYSJRJHM4F7HB4QIMAVVAJRRU4DFWESLHN3QVAGLNZJ7QCGZ2B) |
| Demo feed `thin_dex` (`mock-oracle`) | [`CA3Y53Y367LSWXL4FOIEOEX55EA7HF26XRHUU2VSIXDNFJBIYKAEKAKV`](https://stellar.expert/explorer/testnet/contract/CA3Y53Y367LSWXL4FOIEOEX55EA7HF26XRHUU2VSIXDNFJBIYKAEKAKV) |
| Demo feed `feed_b` (`mock-oracle`) | [`CCVGZWGUBNTE27UWFVWRQCEQEGMKBPGKQSVXUIRPZ5DFNGWTIWLZOIF4`](https://stellar.expert/explorer/testnet/contract/CCVGZWGUBNTE27UWFVWRQCEQEGMKBPGKQSVXUIRPZ5DFNGWTIWLZOIF4) |
| Demo feed `feed_c` (`mock-oracle`) | [`CAY7OUN25G2JW55WSTG6WWOXP2XTZWOJAK47GTLK45A5Y4FAE65MXHCK`](https://stellar.expert/explorer/testnet/contract/CAY7OUN25G2JW55WSTG6WWOXP2XTZWOJAK47GTLK45A5Y4FAE65MXHCK) |
| Demo token DUSTRY | [`CCFC7CE75E7G2K7JQU3GTVV2OEJJQUOP2UY6MBL6FIM5FZRMTZIMFGXY`](https://stellar.expert/explorer/testnet/contract/CCFC7CE75E7G2K7JQU3GTVV2OEJJQUOP2UY6MBL6FIM5FZRMTZIMFGXY) |
| Demo token DUSDC | [`CCYTY2GDKHGNVLJKBZMIBBP3W62JRFRSTVO4M6OMSTMDMFUCK666WJDT`](https://stellar.expert/explorer/testnet/contract/CCYTY2GDKHGNVLJKBZMIBBP3W62JRFRSTVO4M6OMSTMDMFUCK666WJDT) |

Wasm hashes: `parallax` `e07a29183bb6…`, `mock_oracle` `0f79f22e4a1a…`, `mini_lend` `9c186861ce99…`, `arena` `1c621c34f756…`.

### Attack replay transactions

| Step | Result |
|---|---|
| All three feeds report DUSTRY at $1.06 | [tx](https://stellar.expert/explorer/testnet/tx/e84e0452a239cbd6580ce4088a53d4e3b8bc3502109ed5418b7aa2f5b4915210) |
| Parallax stores a $1.06 baseline for DUSTRY | [tx](https://stellar.expert/explorer/testnet/tx/ce559e977f0fd22f092ad229fe1f4bf5441f08708f2685655b1eb2827a0c684d) |
| Lenders put 1,000,000 DUSDC in each pool | [tx](https://stellar.expert/explorer/testnet/tx/8ea613678221c962dc6fd0101ab2fd99ef31af6e615ef5b6eb73b9a96ffc9b6e) |
| The attacker locks 12,500 DUSTRY (about $13,250) in each pool | [tx](https://stellar.expert/explorer/testnet/tx/f1b9e5415061d4f2fd829f2907a6493bc3d18850abe10bf599a050eb69ec3d14) |
| thin_dex reports DUSTRY at $107 | [tx](https://stellar.expert/explorer/testnet/tx/72c5ec8a15503980ea965258375317b1ee738c2f09e4a8d162a6c2963d54a0f0) |
| Naive pool: attacker borrows all 1,000,000 DUSDC | [tx](https://stellar.expert/explorer/testnet/tx/90134e36b08e004319367eb6d3b7e2fbde8615b341d6371692951d1608282056) |
| Parallax drops thin_dex as an outlier and answers $1.06 | [tx](https://stellar.expert/explorer/testnet/tx/74a1457d2754a120021ee24c1b107d7005e5c3cfe322db733a154d6e428cfa10) |
| Guarded pool: the same borrow is refused | The transaction fails: InsufficientCollateral [tx](https://stellar.expert/explorer/testnet/tx/33338392235478289f891c717783d250492eaf1d204fa13e4355166e7399f23f) |
| Two of three feeds now say $107 | [tx](https://stellar.expert/explorer/testnet/tx/572b3c2730b504f2a115472abbff1f0412bf9938235d318ed164f73f5587550b) |
| Parallax refuses: a 100x jump from the $1.06 baseline | [tx](https://stellar.expert/explorer/testnet/tx/285cb7b2540f008073f23d09f8d69d27ba955d1dc00a73bbe5ed5c30a0f78cc5) |
| Guarded pool pauses borrowing | The transaction fails: OraclePriceUnavailable [tx](https://stellar.expert/explorer/testnet/tx/bc368c11e51f57974be687345220251883aec12425129bf0bfd4a844ffb46385) |
<!-- deployment:end -->

### Blend replay on testnet

Recorded 2026-12-17 by the **Deploy to testnet** workflow, from a fresh
throwaway key. A refused step links to its failed transaction. Both pools are built from Blend's published pool contracts
([`vendor/blend`](vendor/blend), hashes checked against Blend's own testnet
deployment) with demo tokens DUSTRY, DUSDC and DBLND that have no value.

![The Blend replay on the app's attack replay page](docs/screenshots/replay-blend.png)

| Contract | Address |
|---|---|
| Blend pool on `thin_dex` alone | [`CDPQNVKMPQXSWJUKT7RXKFG534NCIN3AERF5XR2MJQTIS5MTRI7RKSYI`](https://stellar.expert/explorer/testnet/contract/CDPQNVKMPQXSWJUKT7RXKFG534NCIN3AERF5XR2MJQTIS5MTRI7RKSYI) |
| Blend pool on Parallax | [`CBLFJCRKLOLLLPZAUZOCJO5X5DBNRT7OFCXYJF2HQABWSIC4B4LNLQD3`](https://stellar.expert/explorer/testnet/contract/CBLFJCRKLOLLLPZAUZOCJO5X5DBNRT7OFCXYJF2HQABWSIC4B4LNLQD3) |
| Parallax for this replay | [`CA2P6ULWMWITYE7LNDPDRUQSXNSDPGXBVJYYUDFNK3RFVCLYAVV6POOV`](https://stellar.expert/explorer/testnet/contract/CA2P6ULWMWITYE7LNDPDRUQSXNSDPGXBVJYYUDFNK3RFVCLYAVV6POOV) |
| Blend pool factory | [`CC67GHF4YJFEEJZTFW3WYQQ4SMKJCKVKMNWWBXQFJSWJLACF3I2GBBPG`](https://stellar.expert/explorer/testnet/contract/CC67GHF4YJFEEJZTFW3WYQQ4SMKJCKVKMNWWBXQFJSWJLACF3I2GBBPG) |
| Blend backstop | [`CCP3IBNKFGZNE5PS4QB25MBHBXLH5QDOEOGMPXH42Q2C6CMDYCVHCHR4`](https://stellar.expert/explorer/testnet/contract/CCP3IBNKFGZNE5PS4QB25MBHBXLH5QDOEOGMPXH42Q2C6CMDYCVHCHR4) |

| Step | Result |
|---|---|
| All three feeds report DUSTRY at $1.06 and DUSDC at $1 | [tx](https://stellar.expert/explorer/testnet/tx/976a5a06574cb964e94c335c60eb6a54f9cc0a824b76b151ec2398643601bad9) |
| Parallax stores a $1.06 baseline for DUSTRY | [tx](https://stellar.expert/explorer/testnet/tx/d12c6b56c9994ce737cb64ccbaa5aaee0893cdfcf010f5ac4e45aa74dc99511d) |
| Blend's backstop and pool factory are deployed | [tx](https://stellar.expert/explorer/testnet/tx/d69acca894118f9986b10622276357fadafbc86487e0c0a406ff3ad1f9c0223c) |
| Blend pool on thin_dex alone is created and switched on | [tx](https://stellar.expert/explorer/testnet/tx/13d723ea5f687d1fa752a0ee4c1b03a923cc968cb163d8c07f547bedd89e266a) |
| Blend pool on Parallax is created and switched on | [tx](https://stellar.expert/explorer/testnet/tx/fcdc6b63a461ec7911526ed0e02e21d47fc6db30ea62a8a1d7b360a6e2f65d76) |
| Lenders put 1,000,000 DUSDC in each pool | [tx](https://stellar.expert/explorer/testnet/tx/33673cbdec0f89a1321e8a55d36dc1c845496586b55f79d3865520d995f544bb) |
| The attacker posts 12,500 DUSTRY (about $13,250) in each pool | [tx](https://stellar.expert/explorer/testnet/tx/166d3f0a840e0c15447706762ea26d4aff2724a60534dea31728616f08d9fca4) |
| thin_dex reports DUSTRY at $107 | [tx](https://stellar.expert/explorer/testnet/tx/47d1b72b4cf37323f201c86ed1f92ce02f6ab5b20e007bae76590e51bf84317d) |
| Blend pool on one feed: the attacker borrows 950,000 DUSDC | [tx](https://stellar.expert/explorer/testnet/tx/ee4f93a0358c3d9387f2c1a04c4b66884ad212536e506bc0354a256fd0460a31) |
| Parallax drops thin_dex as an outlier and answers $1.06 | [tx](https://stellar.expert/explorer/testnet/tx/7d56c265a29796f8f20f9722c3ec6b8392d1cb645a63ece1fb4234529fb680ef) |
| Blend pool on Parallax: the same borrow is refused | The transaction fails: Blend error 1205, health check failed [tx](https://stellar.expert/explorer/testnet/tx/55e988b41c17d7f99620b0d3e0b2ac29640e03cb79007abe234cb26a4529c1c7) |
| Blend pool on Parallax: an honest 9,000 DUSDC loan goes through | [tx](https://stellar.expert/explorer/testnet/tx/fb8b5537206fe0beca95c47ad69dec55c384fef95a3f363cb3ae306804e62b77) |
| Two of three feeds now say $107 | [tx](https://stellar.expert/explorer/testnet/tx/dc1f2a91308b80a6a6558b0df7dd23df256cc84da8ab81facce51a1ae8088b8a) |
| Parallax refuses: a 100x jump from the $1.06 baseline | [tx](https://stellar.expert/explorer/testnet/tx/488d4ec2c9320446148b77b5da3c10262bec2bff29ce7b7038c7459e38e0f166) |
| Blend pool on Parallax stops borrowing while there's no price | The transaction fails: Blend can't value the loan [tx](https://stellar.expert/explorer/testnet/tx/952e90ba3352f88f0944c8976101ab45a2c274ac2d44e367dea6b848c9a049d7) |
| Repaying still works without a price: 1,000 DUSDC repaid | [tx](https://stellar.expert/explorer/testnet/tx/bdf1c45f72f59289c80a8dee85aab60270e1fc5c20bf34942dd1291879110e82) |
| Two patient feeds say $1.25, the third still says $1.06 | [tx](https://stellar.expert/explorer/testnet/tx/32a4eae65065c814be8474ad7fa4a3352d9ba2c937bf3c78982e1960635c25c0) |
| Parallax won't store $1.25 as its new baseline | The transaction fails: NotUnanimous, error 13 [tx](https://stellar.expert/explorer/testnet/tx/7dd7dd55bb37e9fc4860c1307b28516f96f2913e83e325764662a9404b54072a) |

## Use it from a pool

A Blend pool's oracle is fixed when the pool is created, so point a new pool at
Parallax:

```bash
stellar contract invoke --id <POOL_FACTORY> --source <you> --network testnet -- \
  deploy --admin <you> --name "My pool" --salt <32 bytes hex> \
  --oracle <PARALLAX_CONTRACT_ID> \
  --backstop_take_rate 1000000 --max_positions 4 --min_collateral 0
```

From Rust, call it with any SEP-40 client. From TypeScript, install the client
from its [GitHub release](https://github.com/vincentofweb3/parallax/releases/tag/client-v0.1.0) (it isn't on npm yet):

```bash
npm install https://github.com/vincentofweb3/parallax/releases/download/client-v0.1.0/parallax-oracle-client-0.1.0.tgz
```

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
