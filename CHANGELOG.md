# Changelog

All notable changes to Parallax are listed here. Dates are in UTC.

## [Unreleased]

### Security

- **A majority of sources can no longer move the baseline** (AUDIT F-12, High).
  Two pushed feeds out of three could raise it 20% every five minutes; a test
  against Blend's pool drained it in 130 minutes. `checkpoint` now needs every
  source to be fresh and to agree, and fails with the new error 13,
  `NotUnanimous`.
- **A disputed baseline no longer expires** (AUDIT F-13, High). With no baseline
  stored, every source must agree, or the new verdict 5, `NoBaseline`.
- Source and guard staleness limits are capped at 24 hours, the oldest price a
  Blend pool accepts (AUDIT F-14).
- `semver` is pinned to a fixed version (GHSA-rfgr-cjwv-66j6).

### Added

- The client is released on GitHub as
  [client-v0.1.0](https://github.com/vincentofweb3/parallax/releases/tag/client-v0.1.0): `Release client`, a workflow run by hand,
  builds and tests it, signs the packed file with a GitHub build attestation
  and attaches it to a release, so it installs with `npm install <release
  file URL>`. The package also has a README, the licence and links back to
  this repo, and a second workflow can publish it to npm once there's an npm
  account.
- `SKILL.md` now names the guard on testnet and the assets it covers, and
  shows a read with the Stellar CLI and with `@stellar/stellar-sdk`, both
  run against that guard. The client isn't on npm, so the skill no longer
  starts with it. It also lists the verdicts and reading statuses.
- The README's comparison now covers XOXNO Lending's price aggregator, next
  to Blend's oracle-aggregator, with each point linked to the line of XOXNO's
  code that shows it. The landing page FAQ has the short version.
- The client is tested against the compiled contract's interface
  (`contracts/parallax/interface.*`, written by `npm run contracts:interface`):
  every call it makes is encoded byte for byte as the contract's spec encodes
  it, and every result, enum, error code and event decodes. CI fails if the
  committed interface stops matching the build, and notes whether the build is
  the guard on testnet. It is: both are SHA-256 `e07a2918…`. The idea comes
  from Sub-Rosa's bindings check.
- Every error code is made to happen once, through the public client, in
  `contracts/parallax/src/test/errors.rs`. That found code 1, `NotInitialized`,
  untested until now. [`docs/ERRORS.md`](docs/ERRORS.md) says what raises each
  code and what to do, and `npm run check:errors` (in CI) fails if the
  contract, its test, the client and the doc stop listing the same codes. The
  idea comes from Sub-Rosa's error registry.
- *Be the liar*: attack Parallax yourself on testnet, with no wallet
  (`contracts/arena`, `scripts/arena-testnet.sh`, `#/liar`).
- *Check a pool* reads mainnet pools, names the oracle behind them, and shows
  which tokens two independent networks price today.
- Refused borrows and a refused checkpoint are recorded as failed transactions
  in both testnet replays.
- Four more tests against Blend's pool, including two liars held for a week.
- The February attack replayed against Blend's own pool contracts:
  `contracts/parallax/src/test/blend.rs` runs it on Blend's published pool,
  factory, backstop, emitter and Comet wasm (in `vendor/blend`, MIT), and
  `scripts/blend-testnet.sh` with the **Blend replay on testnet** workflow runs
  it on testnet.
- README: live app link, workflow badges, a judges guide, an evidence table and
  a comparison with Blend's oracle-aggregator.
- `docs/VERIFICATION.md`, a dated list of checks with their results.
- AUDIT F-11: in a Blend pool a refusal also blocks liquidations and collateral
  withdrawals.

### Changed

- The landing page opens with a chart recorder: three feeds, a pen you can drag
  to make each one lie, and Parallax's answer, judged in the browser by the
  guard's own rules. It replaces the orbit, the looping demo and the card rows.
  Below it are the February attack rerun with a transaction for each result, one
  read worked through step by step, a chart of how far each kind of lie gets,
  the limits, and common questions.
- The demo film is on YouTube: https://youtu.be/vlDoqe1BPMQ. The README and the
  landing page link to it.
- *Live feeds* lists refusals under the chart, so the chart card is no longer
  mostly empty.
- The client gives up on a request after 20 seconds, and on a transaction soon
  after it can no longer land. Before, a dropped connection could leave *Be the
  liar* waiting for minutes without a word.
- The app uses `@stellar/varial-sdk`: Freighter is now called Varial.
- Wrong claims removed from the app and docs: an existing pool can't switch to
  Parallax, because Blend fixes a pool's oracle at creation, and an asset with two
  sources can't outvote a liar, only refuse.
- Incident wording: about $10.2M was drained and about $7.3M later frozen, not
  "lost". AUDIT F-02 is now "partly fixed", because GitHub skips many
  scheduled runs. The live feeds page says testnet prices aren't market prices.
- Keeper workflow runs at minutes 7, 22, 37 and 52, away from the busy top of
  the hour; GitHub Actions moved to `checkout`, `setup-node` and
  `upload-artifact` v7, which run on Node 24.
- Web app: no sideways scrolling on the overview, a more solid header, prices
  shown with two decimals (four below $1), long staleness limits in hours, the
  live feeds layout fixed at laptop widths, the replay's first step linked to
  the right transaction, page changes open at the top at once, and paragraph
  spacing in the docs.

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
