# Blend v2 contracts (compiled, unmodified)

These are Blend's own compiled contracts, used to test and replay Parallax
against a real Blend pool instead of a stand-in.

- **Source:** the `wasm/` folder of the `blend-contract-sdk` crate, version
  2.25.0, published by Blend on crates.io
  (https://crates.io/crates/blend-contract-sdk). MIT licence, see `LICENSE`.
- **Unmodified:** `sha256sum -c SHA256SUMS` checks every file.

| File | SHA-256 | Same hash on Blend's testnet deployment |
|---|---|---|
| `pool.wasm` | `a41fc53d…1350e` | Yes: `lendingPoolV2` |
| `pool_factory.wasm` | `31328050…d755ca9` | Yes: `poolFactoryV2` |
| `backstop.wasm` | `c1f4502a…faffbc2` | Yes: `backstopV2` |
| `emitter.wasm` | `438a5528…e7b89` | Yes: `emitter` |
| `comet.wasm` | `5d721fa5…f7436dd8` | Blend's LP contract; Blend's testnet LP was deployed from an older build |

**Also the pool Blend deploys on mainnet today.** Blend's v2.1 pool factory,
`CACUXRNBUFV7BFPKUDLVJFQI6H7EHHNSJPOFJSCWJCYUUYMORM6C63AL` (listed in
https://docs.blend.capital/mainnet-deployments), runs the `pool_factory.wasm`
above and creates pools from `pool.wasm` above. To check, read its `PoolMeta`:

```bash
stellar contract read --id CACUXRNBUFV7BFPKUDLVJFQI6H7EHHNSJPOFJSCWJCYUUYMORM6C63AL \
  --rpc-url https://mainnet.sorobanrpc.com \
  --network-passphrase "Public Global Stellar Network ; September 2015" \
  --durability persistent --output json
```

Blend publishes its testnet hashes in `testnet.contracts.json` of
https://github.com/blend-capital/blend-utils.

Used by:

- `contracts/parallax/src/test/blend.rs`: the attack replay as unit tests,
  run by `cargo test`.
- `scripts/blend-testnet.sh`: the same replay on Stellar testnet.

Parallax is independent software, not affiliated with Blend.
