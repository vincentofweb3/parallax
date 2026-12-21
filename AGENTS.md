# Notes for coding agents

## Layout

- `contracts/parallax`: the guard. `contracts/mock-oracle`, `contracts/mini-lend`: test doubles.
- `contracts/arena`: testnet stage behind the app's Be the liar page.
- `packages/parallax-js`: TypeScript client (`@parallax-oracle/client`).
- `services/keeper`: checkpoint and event keeper.
- `app`: web app.
- `scripts`: testnet deploy and attack replay.

## Commands

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
stellar contract build --out-dir wasm
npm run contracts:interface      # after the build; commit the result
cargo test -p arena -- --ignored # after the build
npm install
npm run build && npm run typecheck && npm test
npm run check:errors             # error codes match everywhere
npm run dev                      # web app
./scripts/deploy-testnet.sh      # testnet only, throwaway key
```

## Rules

- Keep the guard's decision logic in `guard.rs` pure, and mirror any change in
  `packages/parallax-js/src/guard.ts` with a matching test.
- Every admin change other than adding a new asset goes through the timelock.
  Don't add an upgrade function or a way to set a price.
- Oracle addresses come only from the providers' published docs; record the
  source in `docs/oracles.md`.
- Never commit secret keys, `.env` files or `deployments/logs/`.
- The app must label demo data as demo.
