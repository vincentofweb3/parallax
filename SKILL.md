---
name: parallax-price-guard
description: Read a price for a Stellar asset that several oracles agree on, through a Parallax guard (a SEP-40 oracle), or point a lending pool at one. Use when a Soroban contract, dapp, bot or agent needs a price it can't be tricked by one pushed feed, or needs to explain why no price was given.
---

# Using a Parallax guard

A Parallax guard is a SEP-40 oracle. It reads two to eight sources
(Reflector, RedStone, Chainlink) for each asset and answers only when enough
of them are fresh and agree, and the agreed price hasn't jumped more than 20%
from the last price every source agreed on. Otherwise it gives no price.

Parallax is hackathon software with an internal review only. It runs on
testnet; there is no mainnet guard.

## The guard on testnet

- Contract: `CAWSKRNJEYAIORRKCX6FGCOFMLRUGWFVE54O2T7WR7JVC2HV5E3FWKOK`
- Assets: `Other("BTC")`, `Other("ETH")`, `Other("XLM")` and
  `Stellar(CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC)` (XLM's
  token). `assets()` lists them.
- `decimals()` is 7 and `resolution()` is 300 seconds.

## Read a price

- `lastprice(asset) -> Option<PriceData>`: `None` means "don't act on a price
  now". Treat it like a paused market: never as zero, and never fall back to a
  single oracle.
- `check(asset) -> Report`: the verdict, every source's reading with its
  status, the baseline, and which sources were dropped. Use it to explain a
  refusal. It doesn't change anything.

With the Stellar CLI. Because of `--send=no` the read is only simulated and
nothing is signed or sent, even when `lastprice` publishes a `refused` or
`outlier` event (without it, the CLI sends a transaction whenever the
simulation shows an event). Any valid account id works as the source:

```bash
stellar contract invoke --network testnet --send=no \
  --id CAWSKRNJEYAIORRKCX6FGCOFMLRUGWFVE54O2T7WR7JVC2HV5E3FWKOK \
  --source-account GCHBOQYBIQFTRSCEYQGUQGCMDSJY3RRRD3FYWWLQV7AVA5XE7KXXTGYX \
  -- lastprice --asset '{"Other":"BTC"}'
# {"price":"451740688149","timestamp":1797847874}  ->  45,174.0688149
```

With `@stellar/stellar-sdk` (17 or later), which reads the guard's interface
from the chain:

```ts
import { contract, Networks } from "@stellar/stellar-sdk";

const guard = await contract.Client.from({
  contractId: "CAWSKRNJEYAIORRKCX6FGCOFMLRUGWFVE54O2T7WR7JVC2HV5E3FWKOK",
  networkPassphrase: Networks.TESTNET,
  rpcUrl: "https://soroban-testnet.stellar.org",
});
const btc = { tag: "Other", values: ["BTC"] };
const { result: price } = await guard.lastprice({ asset: btc }); // null = no price
const { result: report } = await guard.check({ asset: btc });   // report.verdict: see below
```

From a Soroban contract, call it like any SEP-40 oracle and stop when the
answer is `None`.
[`contracts/mini-lend`](https://github.com/vincentofweb3/parallax/blob/main/contracts/mini-lend/src/lib.rs)
does this in a few lines.

There's also a typed TypeScript client, `@parallax-oracle/client`, with the
guard's logic ported line for line
([`packages/parallax-js`](https://github.com/vincentofweb3/parallax/tree/main/packages/parallax-js)).
It isn't on npm yet; install it from its
[GitHub release](https://github.com/vincentofweb3/parallax/releases/tag/client-v0.1.0), which GitHub Actions built and signed:

```bash
npm install https://github.com/vincentofweb3/parallax/releases/download/client-v0.1.0/parallax-oracle-client-0.1.0.tgz
```

## What `check` says

| Verdict | Meaning |
|---|---|
| 0 `Accepted` | A price was given. |
| 1 `UnknownAsset` | The guard doesn't cover this asset. |
| 2 `NoQuorum` | Too few sources are fresh and valid. |
| 3 `Disagreement` | Fresh sources disagree and too few agree with each other. |
| 4 `BaselineJump` | The agreed price moved more than 20% from the last price every source agreed on. |
| 5 `NoBaseline` | Not every source agrees and there's no stored price to settle it. |

Each reading's status: 0 `Agrees`, 1 `Stale`, 2 `Unavailable`, 3 `Invalid`
(zero, negative or future-dated), 4 `Outlier`.

## Point a pool at it

Blend pools fix their oracle when they're created: pass the guard's contract
id as `--oracle` to the pool factory's `deploy`. Every reserve must be covered
by its token address (`Asset::Stellar`), not by a symbol.

## Keep it healthy

Call `checkpoint(asset)` every few minutes so the jump check has a recent
price to compare with. Anyone may call it. It stores a new price at most once every 300 seconds
per asset, and only when every source is fresh and agrees; error
13 `NotUnanimous` means one doesn't, and the old price stays. If the same
source stays stale, replace it through `propose`, which waits 24 hours in
public before it can be executed. The repo's `services/keeper` does the
checkpoints.

Only the guard's admin can call `propose`, `cancel` and `add_asset`, so don't
try them on someone else's guard. Anyone may call `execute` once the 24-hour
timelock has passed, and anyone may call `checkpoint`.

Error codes 1 to 13 are listed in
[`docs/ERRORS.md`](https://github.com/vincentofweb3/parallax/blob/main/docs/ERRORS.md).
A pool reading prices never sees them: `lastprice` returns `None` instead.

## Don't

- Don't fall back to a single oracle when the guard gives no price.
- Don't retry `refused` events as if they were errors; they mean the sources
  disagree.
- Don't use the testnet guard's prices on mainnet.
