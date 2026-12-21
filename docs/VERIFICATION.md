# Verification log

What was checked, when, and what came out. Times are UTC. Every testnet run
uses a fresh throwaway key funded by Friendbot. Links open the GitHub Actions
run or the transaction on stellar.expert, so each line can be checked again.

## 2026-12-21

| Time | Check | Result | Proof |
|---|---|---|---|
| 16:41 | The released client works outside the repo | Installed from the release link into an empty project: it passes TypeScript's strict `NodeNext` check, and the README's example reads BTC from the guard on testnet | [Release client-v0.1.0](https://github.com/vincentofweb3/parallax/releases/tag/client-v0.1.0) |
| 16:41 | The released client was built from this repo | GitHub's attestation record for the file's SHA-256 (`a89e4558…`) names the `Release client` workflow on `main`, commit `6d7e3a0` and the run that built it | [Run 50848447585](https://github.com/vincentofweb3/parallax/actions/runs/50848447585) |
| 10:12 | The guard on testnet runs this repository's code | `stellar contract fetch` of [`CAWSKR…WKOK`](https://stellar.expert/explorer/testnet/contract/CAWSKRNJEYAIORRKCX6FGCOFMLRUGWFVE54O2T7WR7JVC2HV5E3FWKOK) and `stellar contract build` of commit `4ea9ea4` (Stellar CLI 30.0.1) both have SHA-256 `e07a29183bb6fec053abc9ddc6f9f209e492b6b2370ecad7d762993d3b7b6b16`, the hash in `deployments/testnet.json` | The commands below |
| 10:12 | The client against the compiled contract's interface | 27 tests pass: every call byte for byte, every result, enum, error code and event. Four deliberate breaks to the client (a field it sends, a field it reads, an enum value, an event field) each made a test fail | `npm test -w packages/parallax-js interface` |
| 10:03 | Every error code made to happen | All 13 codes, through the public client, in CI | [Run 50776125166](https://github.com/vincentofweb3/parallax/actions/runs/50776125166) |

To check the first line yourself:

```bash
stellar contract build --out-dir wasm
sha256sum wasm/parallax.wasm
stellar contract fetch --id CAWSKRNJEYAIORRKCX6FGCOFMLRUGWFVE54O2T7WR7JVC2HV5E3FWKOK \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" -o live.wasm
sha256sum live.wasm
```

## 2026-12-17

| Time | Check | Result | Proof |
|---|---|---|---|
| 13:38 | Fixed guard, replays and arena deployed from branch `two-liars` | Live guard [`CAWSKR…WKOK`](https://stellar.expert/explorer/testnet/contract/CAWSKRNJEYAIORRKCX6FGCOFMLRUGWFVE54O2T7WR7JVC2HV5E3FWKOK) over Reflector, RedStone and Chainlink, and arena [`CCCAZC…6G4J`](https://stellar.expert/explorer/testnet/contract/CCCAZCTIJ4U4VZEXVUFAJF63R7XFTHX6VDRUFTAXKSSWCX2OBEFI6G4J). The guard deployed on 14 December still runs the old code and is retired | [Run 50065683249](https://github.com/vincentofweb3/parallax/actions/runs/50065683249) |
| 13:38 | February attack against Blend's own pool contracts, with every refusal on the ledger | Pool on one feed: 950,000 of 1,000,000 DUSDC borrowed. Pool on Parallax: the same borrow fails with Blend error 1205, an honest loan works, and with two feeds pushed borrowing stops while repaying works | [Drain](https://stellar.expert/explorer/testnet/tx/ee4f93a0358c3d9387f2c1a04c4b66884ad212536e506bc0354a256fd0460a31), [refused borrow](https://stellar.expert/explorer/testnet/tx/55e988b41c17d7f99620b0d3e0b2ac29640e03cb79007abe234cb26a4529c1c7), [paused borrow](https://stellar.expert/explorer/testnet/tx/952e90ba3352f88f0944c8976101ab45a2c274ac2d44e367dea6b848c9a049d7), [repay](https://stellar.expert/explorer/testnet/tx/bdf1c45f72f59289c80a8dee85aab60270e1fc5c20bf34942dd1291879110e82) |
| 13:38 | Two patient liars on testnet: both feeds at $1.25 for over five minutes | `checkpoint` fails with `NotUnanimous` and the baseline stays at $1.06 | [Failed transaction](https://stellar.expert/explorer/testnet/tx/7dd7dd55bb37e9fc4860c1307b28516f96f2913e83e325764662a9404b54072a) |
| Day | Two liars with patience, against Blend's pool code and the guard as deployed on 14 and 16 December | **Failed.** Two of three feeds held at $107, with `checkpoint` called every five minutes, drained the pool on Parallax in 130 minutes. Fixed the same day | AUDIT F-12 and F-13 |
| Day | The same attack against the fixed guard | Held for seven days, 201 attempts, nothing lent | `cargo test -p parallax blend` |
| Day | Contract tests, lint and format on the fixed code | 51 guard, 5 arena (one on the compiled contracts) and 1 mock test pass; clippy and fmt clean | `cargo test --workspace` |
| Day | Pool code Blend's v2.1 factory deploys on mainnet | `a41fc53d…`, the same as `vendor/blend/pool.wasm` | Command in [`vendor/blend/README.md`](../vendor/blend/README.md) |
| Day | Oracles behind the two V2 pools in Blend's mainnet list | One Reflector contract each. USTRY is priced by Reflector at $1.0818 and RedStone at $1.0838 | [Check a pool](https://parallax-2neb.vercel.app/#/integrate) |

## 2026-12-16

| Time | Check | Result | Proof |
|---|---|---|---|
| 07:15 | February attack against Blend's own pool contracts, on testnet | Pool on one feed: 950,000 of 1,000,000 DUSDC borrowed against $13,250 of collateral. Pool on Parallax: the same borrow fails with Blend error 1205; an honest 9,000 DUSDC loan goes through; with two feeds pushed Parallax refuses, borrowing stops and repaying works | [Run 49742093567](https://github.com/vincentofweb3/parallax/actions/runs/49742093567), [drain](https://stellar.expert/explorer/testnet/tx/7d1f9ccf175316038d51ad7c2c26656006fd8fe03afb7dda9d2110ea5bd38f5b), [outlier dropped](https://stellar.expert/explorer/testnet/tx/29993483d4b02a4f0fd91d0060a14d420262b23e32899e32a5b267ec89eaac65), [refusal](https://stellar.expert/explorer/testnet/tx/ad2229d0e29d7e92834c8d89c1175ee9ca7a502d79a712993be5fc5ec59e2ee3) |
| 07:15 | Blend wasm used on testnet matches what Blend deployed | Pool `a41fc53d…`, pool factory `31328050…`, backstop `c1f4502a…`, emitter `438a5528…` match Blend's testnet deployment; the script checks `vendor/blend/SHA256SUMS` before uploading | [`vendor/blend/README.md`](../vendor/blend/README.md) |
| 07:15 | CI on commit `c9b7226` | fmt, clippy, 44 contract tests (41 guard and math, 3 against Blend's pool wasm), 1 mock oracle test, 22 client tests, 3 keeper tests, typecheck and build all pass | [Run 49742049328](https://github.com/vincentofweb3/parallax/actions/runs/49742049328) |
| 02:59 | Keeper, first scheduled run | Success. GitHub runs schedules on a best-effort basis: this was the only scheduled run in the first 20 hours (AUDIT F-02) | [Run 49706206361](https://github.com/vincentofweb3/parallax/actions/runs/49706206361) |

## 2026-12-15

| Time | Check | Result | Proof |
|---|---|---|---|
| 07:21 | Keeper pass on the live guard | BTC, ETH, XLM and XLM by token contract all accepted from agreeing oracles | [Run 49487271901](https://github.com/vincentofweb3/parallax/actions/runs/49487271901) |
| 06:10 | Keeper pass on the live guard | All four assets accepted | [Run 49477033866](https://github.com/vincentofweb3/parallax/actions/runs/49477033866) |
| Day | Every page of the live app in light and dark mode, desktop and phone widths | All pages load and read testnet; ten layout fixes made and pushed | [Live app](https://parallax-2neb.vercel.app/) |

## 2026-12-14

| Time | Check | Result | Proof |
|---|---|---|---|
| 19:24 | Keeper pass after the per-source staleness fix | All four assets accepted | [Run 49372186453](https://github.com/vincentofweb3/parallax/actions/runs/49372186453) |
| Evening | February attack against two demo pools (`mini-lend`), on testnet | Pool on one feed drained of 1,000,000 DUSDC; pool on Parallax refused the borrow; two pushed feeds refused | [Drain](https://stellar.expert/explorer/testnet/tx/777981ab1e129919c26398f84d3f11e171ba2ab7d29200a3b64bf3bc15bded6e), [outlier dropped](https://stellar.expert/explorer/testnet/tx/e77c62d87e3225017206b23f64454880315aa0131d2498221e5134945e1f62bd), [refusal](https://stellar.expert/explorer/testnet/tx/fe6eb9c10b73675073cd5eaac53c95483dfc21c03307e96a4cea820f377f67d8) |
| Evening | Live guard deployed over Reflector, RedStone and Chainlink | Baselines stored for all four assets | [`CBDGGM…AK3Q`](https://stellar.expert/explorer/testnet/contract/CBDGGM2QKS7WFJUJ3LMNKMOHNVEKGT7XTFNIST4YWULI3OLHZNDWAK3Q) |

## How to repeat these

- **Tests, no network:** `cargo test --workspace` and `npm test`.
- **Blend replay, no network:** `cargo test -p parallax blend`.
- **On testnet:** run the **Deploy to testnet** or **Blend replay on testnet**
  workflow from the Actions tab, or `./scripts/deploy-testnet.sh` locally.

## Not verified

- No third-party audit (see [`AUDIT.md`](../AUDIT.md) for the internal review).
- Nothing is deployed on mainnet.
- The attacks use demo feeds and demo tokens with no value, because a real
  oracle can't be pushed on purpose.
- Testnet oracles publish testnet prices, which can drift from market prices.
