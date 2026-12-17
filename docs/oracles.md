# Oracle sources

Parallax reads each provider through its own interface. The addresses below are
the ones in `packages/parallax-js/src/networks.ts` and `scripts/deploy-testnet.sh`,
checked on 2026-12-14 against the Stellar developer docs' list of oracle
providers, <https://developers.stellar.org/docs/data/oracles/oracle-providers>,
which links each provider's own documentation.

Re-check them before any deploy: providers move contracts, and testnet resets.

## Testnet

| Provider | Contract | What it serves | Parallax feed type |
|---|---|---|---|
| Reflector | `CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP` | Stellar DEX prices | `Feed::Sep40` with `Asset::Stellar` |
| Reflector | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | External CEX and DEX prices | `Feed::Sep40` with `Asset::Other` |
| Reflector | `CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W` | Fiat exchange rates | `Feed::Sep40` |
| RedStone | `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3` | Multi-feed adapter: BTC, ETH, XLM, USDC, PYUSD, SolvBTC | `Feed::RedStone` |
| Chainlink | `CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4` | Data Feeds proxy (BTC/USD on testnet) | `Feed::Chainlink` |

## Mainnet

| Provider | Contract | What it serves |
|---|---|---|
| Reflector | `CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M` | Stellar DEX prices |
| Reflector | `CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN` | External CEX and DEX prices |
| Reflector | `CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC` | Fiat exchange rates |
| RedStone | `CA526Y2NQWGWVVQ7RFFPGAZMU66PSYJ3UC2MTVAV4ZU7OM5BOPHDXUSG` | Multi-feed adapter |
| Chainlink | `CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ` | Data Feeds proxy |

Parallax is not deployed to mainnet. The app's *Check a pool* reads the Reflector
and RedStone contracts above to show which independent networks price a mainnet
pool's tokens.

The YieldBlox pool offered there, `CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS`,
is in Blend's [mainnet list](https://github.com/blend-capital/blend-utils/blob/main/mainnet.contracts.json),
and [Blockaid's write-up](https://blockaid.io/blog/73-quarantined-how-blockaid-and-stellar-validators-contained-a-10m-price-manipulation-attack)
names it as the pool drained on 22 February 2026 (checked 2026-12-17).

## Provider documentation

- Reflector: <https://reflector.network/docs>
- RedStone on Stellar: <https://docs.redstone.finance/docs/technical-reference/non-evm-chains/stellar/>
- Chainlink Data Feeds on Stellar: <https://docs.chain.link/data-feeds/stellar>

## Planned

Pyth on Stellar publishes signed updates that a caller verifies, rather than a
stored price that can be read. Adding it means a pull step in the keeper and a
verifier read in the guard, so it is listed as planned.
