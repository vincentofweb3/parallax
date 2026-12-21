# @parallax-oracle/client

TypeScript client for [Parallax](https://github.com/vincentofweb3/parallax), a
SEP-40 price guard on Stellar. For each asset the guard reads several oracles
(Reflector, RedStone, Chainlink) and gives a price only when enough of them
are fresh and agree, and the price hasn't jumped more than 20% from the last
price they all agreed on.

Parallax is hackathon software with an internal review only. It runs on
testnet; there is no mainnet guard.

It isn't on npm yet. Install it from the
[GitHub release](https://github.com/vincentofweb3/parallax/releases/tag/client-v0.1.0),
which GitHub Actions built and signed:

```bash
npm install https://github.com/vincentofweb3/parallax/releases/download/client-v0.1.0/parallax-oracle-client-0.1.0.tgz
gh attestation verify parallax-oracle-client-0.1.0.tgz --repo vincentofweb3/parallax  # optional, on a downloaded copy
```

You still import it as `@parallax-oracle/client`. Node 22.12 or later, or any
bundler. ESM only.

## Read a price

```ts
import { ParallaxClient, TESTNET, otherAsset, Verdict, VERDICT_TEXT, formatPrice } from "@parallax-oracle/client";

const px = new ParallaxClient("CAWSKRNJEYAIORRKCX6FGCOFMLRUGWFVE54O2T7WR7JVC2HV5E3FWKOK", TESTNET);

const price = await px.lastprice(otherAsset("BTC")); // null means "don't act on a price now"
if (price) console.log(formatPrice(price.price, 7));

const report = await px.check(otherAsset("BTC"));
if (report.verdict !== Verdict.Accepted) console.log(VERDICT_TEXT[report.verdict]);
```

`check` returns the verdict, every source's reading with its status, the
stored baseline and which sources were dropped, so you can show why no price
was given. Reads are simulated and need no account or signature.

The guard on testnet covers `otherAsset("BTC")`, `otherAsset("ETH")`,
`otherAsset("XLM")` and `stellarAsset("CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC")`.

## What else is in it

- `ParallaxClient`: every read (`assets`, `sources`, `config`, `baseline`,
  `pending`, …) and every write (`checkpoint`, `addAsset`, `propose`,
  `execute`, `cancel`), which take a `Signer` such as `keypairSigner(secret)`.
- `evaluate(readings, config, now, baseline)`: the guard's decision logic,
  ported line for line from the contract, to simulate a verdict offline.
- `decodeEvent`: decodes the guard's events (`refused`, `baseline`, …).
- `PARALLAX_ERRORS`: the contract's error codes 1 to 13, explained in
  [docs/ERRORS.md](https://github.com/vincentofweb3/parallax/blob/main/docs/ERRORS.md).

The package's tests check every call against the compiled contract's
interface, so the client and the contract can't drift apart unnoticed.

## Licence

MIT
