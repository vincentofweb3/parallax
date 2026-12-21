# Contributing

Thanks for helping. This file covers setting up, the checks every change must
pass, and how changes are made.

## Set up

You need Node 22.12 or later. For the contracts you also need Rust (stable,
with the `wasm32v1-none` target from `rust-toolchain.toml`), the Stellar CLI 30+
and `jq`.

```bash
git clone https://github.com/vincentofweb3/parallax
cd parallax
npm install          # client, keeper and app
npm run dev          # the web app on http://localhost:5173
```

## Checks

Run these before opening a pull request. CI runs the same ones.

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
stellar contract build --out-dir wasm
cargo test -p arena -- --ignored   # needs the build above
npm run contracts:interface        # then commit contracts/parallax/interface.*
npm run build -w packages/parallax-js
npm run typecheck
npm test
npm run check:errors   # error codes match in the contract, client and docs
npm run build -w services/keeper
npm run build -w app
```

## Rules for changes

- **The guard decision lives in two places:** `contracts/parallax/src/guard.rs`
  and its TypeScript port `packages/parallax-js/src/guard.ts`. Change both
  together, and add the same test case to `contracts/parallax/src/test.rs` and
  `packages/parallax-js/test/guard.test.ts`.
- **Contract types** in `types.rs` have matching TypeScript types and ScVal
  conversion in `packages/parallax-js/src/{types,scval}.ts`.
- **New checks or settings** need a test for the accepting case and the
  refusing case, and a line in `ARCHITECTURE.md`.
- **Oracle addresses** go in `packages/parallax-js/src/networks.ts` and
  `docs/oracles.md`, with the page you checked them on and the date.
- **Never commit a secret key**, even a testnet one. Scripts fund throwaway keys
  with Friendbot; `.env` is git-ignored.
- **Security issues** go through [`SECURITY.md`](SECURITY.md), not public
  issues.
- Keep `CHANGELOG.md` up to date.

## Commits and pull requests

Write commit messages in the imperative ("Add a per-source staleness limit"),
with a short body that says why. A pull request should say what changes for a
pool or a user, how it was tested, and whether it changes the deployed
contract's interface.

By contributing you agree that your work is released under the
[MIT license](LICENSE).
