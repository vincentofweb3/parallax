# Changelog

All notable changes to Parallax are listed here. Dates are in UTC.

## [0.1.0] - 2026-12-14

### Added

- `contracts/parallax`: a SEP-40 price guard over Reflector, RedStone and
  Chainlink, with per-source staleness limits, a quorum of two, the median,
  outlier dropping or refusal, a baseline jump check with a permissionless,
  rate-limited `checkpoint`, a timelocked admin and no upgrade path.
- `contracts/mock-oracle` and `contracts/mini-lend`: demo contracts for the
  February 2026 attack replay.
- `@parallax-oracle/client`: typed client, ScVal conversion, event decoding,
  verified oracle addresses and a TypeScript port of the guard decision.
- `services/keeper`: checkpoints every guarded asset on a schedule, keeps
  refusal and outlier events, and serves `/health`, `/status` and `/events`.
- The web app: overview, live feeds dashboard, attack replay, integration
  guide and docs, with animated light and dark themes.
- Testnet deploy and replay scripts, and GitHub Actions for CI, deploying to
  testnet and running the keeper every 15 minutes.
- `ARCHITECTURE.md`, `IMPLEMENTATION.md`, `AUDIT.md`, `SECURITY.md` and
  `CONTRIBUTING.md`.
- Vercel settings for both the repository root and the `app` folder.

### Fixed

- Each source now has its own staleness limit, so oracles that update hourly on
  testnet are counted as fresh (AUDIT F-01).
- The keeper workflow now starts (AUDIT F-02).
- The integration page's attack simulation compares 7-decimal prices, as the
  contract does (AUDIT F-10).

### Deployed

- Testnet guard and replay contracts; addresses and transaction hashes are in
  `deployments/testnet.json` and the README.
