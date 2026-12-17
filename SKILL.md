---
name: parallax-price-guard
description: Read a safe price for a Stellar asset through a Parallax guard, or point a lending pool at one. Use when a Soroban contract, dapp or agent needs a price that several oracles agree on.
---

# Using a Parallax guard

A Parallax guard is a SEP-40 oracle that answers only when enough independent
sources (Reflector, RedStone, Chainlink) are fresh and agree.

## Read a price

- `lastprice(asset) -> Option<PriceData>`: `None` means "don't act on a price
  now". Treat it like a paused market, never as zero.
- `check(asset) -> Report`: the verdict, every source reading with its status,
  the baseline, and which sources were dropped. Use it to explain a refusal.
- `decimals()` is 7. Assets are `Asset::Stellar(token)` or `Asset::Other(symbol)`.

TypeScript:

```ts
import { ParallaxClient, TESTNET, otherAsset, Verdict, VERDICT_TEXT } from "@parallax-oracle/client";
const px = new ParallaxClient(GUARD_ID, TESTNET);
const r = await px.check(otherAsset("BTC"));
if (r.verdict !== Verdict.Accepted) console.log(VERDICT_TEXT[r.verdict]);
```

## Point a pool at it

Blend pools fix their oracle at creation: pass the guard's contract id as
`--oracle` to the pool factory's `deploy`. Every reserve must be guarded by its
token address (`Asset::Stellar`).

## Keep it healthy

Call `checkpoint(asset)` every few minutes (anyone may; it is rate-limited) so
the baseline check has a recent reference. `services/keeper` does this. It works
only when every source is fresh and agrees; `NotUnanimous` (error 13) means one
doesn't, and the old baseline stays. If the same source stays stale, replace it
through `propose`: the baseline can't move without it.

## Don't

- Don't fall back to a single oracle when the guard refuses.
- Don't treat `refused` events as errors to retry; they mean the sources disagree.
