# Security review

> **This is an internal review by the authors, not a third-party audit.**
> Parallax has not been audited by an independent firm. Do not use it to
> secure real funds until it has been. The path to mainnet in
> [`IMPLEMENTATION.md`](IMPLEMENTATION.md) starts with an external audit.

| | |
|---|---|
| Scope | `contracts/parallax` (the guard). `contracts/mock-oracle`, `contracts/mini-lend` and `contracts/arena` are demo contracts and are reviewed only for the replay and the *Be the liar* page. The client, keeper, app, scripts and workflows are reviewed for key handling and secrets |
| Code reviewed | `main` as of 14 December 2026; the baseline rules again on 17 December 2026 |
| Toolchain | Rust stable, soroban-sdk 30, Stellar CLI 30.0.1, Node 22 |
| Method | Line-by-line reading of every contract file, the threat model below, the automated checks listed in section 4, and observing the guard live on testnet |

## 1. What Parallax must guarantee

| # | Property | Where it is enforced | Tested by |
|---|---|---|---|
| P1 | A price is returned only when at least `min_quorum` (≥ 2) fresh, valid sources agree within `max_spread_bps` | `guard.rs` steps 3 to 5 | `refuses_without_quorum`, `refuses_when_no_two_agree`, `drops_one_poisoned_source` |
| P2 | One source can't move the answer, whatever value it reports | Median, then outlier removal, then a re-check against the final median | `drops_one_poisoned_source`, `one_huge_value_cannot_move_a_median_of_three`, `replay_parallax_pool_holds` |
| P3 | While at least one source reports the honest price, the others can't move the answer more than `max_jump_bps` from the baseline, however long they try | `guard.rs` step 6; `checkpoint` stores only a price every source agrees on | `a_majority_cannot_move_the_baseline`, `a_disputed_baseline_never_expires`, `without_a_baseline_every_source_must_agree`, `blend_pool_on_parallax_outlasts_two_liars_for_a_week` |
| P3a | Sources that all move together can't move the answer faster than `max_jump_bps` per `resolution` from a recent baseline | `checkpoint` clamping | `baseline_refuses_a_coordinated_jump`, `checkpoint_walks_the_baseline_slowly`, `every_source_lying_together_is_the_limit` |
| P4 | A source that fails, panics or is missing can't make the guard panic | `feeds.rs` reads with `try_` calls | `a_failing_source_never_breaks_the_read`, `missing_feeds_are_unavailable` |
| P5 | Stale, future-dated, zero, negative or overflowing readings are never used | `guard.rs` step 3, `math.rs` checked arithmetic | `ignores_a_stale_source_when_quorum_remains`, `future_timestamps_are_invalid`, `zero_and_negative_prices_are_invalid`, `huge_prices_do_not_overflow` |
| P6 | Only the admin can change settings, and every change to a guarded asset waits for the timelock | `require_auth` on `add_asset`, `propose`, `cancel`; `eta` check in `execute` | `add_asset_needs_the_admin`, `proposals_need_the_admin_and_can_be_cancelled`, `changes_wait_for_the_timelock` |
| P7 | No setting can leave an asset unable to reach its quorum | `check_config`, `check_sources`, `check_change` (run at `propose` and again at `execute`) | `constructor_rejects_bad_settings`, `proposals_are_validated`, `add_asset_validates_sources` |
| P8 | Work per read is bounded | At most 8 sources, at most 32 assets, fixed-size arrays | `asset_limit_is_enforced` |
| P9 | The code a pool reviewed is the code it keeps calling | No upgrade function | By inspection |

## 2. Threat model

| Actor | Can do | Can't do |
|---|---|---|
| Market manipulator | Push one thin market, and the feeds that follow it, to any price | Move the median while two other sources agree (P2); move the price more than `max_jump_bps` in total with a majority of sources (P3), or more than that per window with all of them (P3a) |
| Broken or malicious oracle | Return any value, any timestamp, panic, or vanish | Break the read (P4); be used when stale or future-dated (P5) |
| Anyone | Call `checkpoint` and `execute`, read everything | Checkpoint more than once per `resolution` per asset; store a baseline that any source disputes; execute before `eta` |
| Admin | Add assets; propose, execute and cancel changes | Change an existing asset's sources or the settings without the timelock; set a timelock over 30 days; upgrade the code |
| Pool | Read prices | Change anything in Parallax |

Out of scope: the oracles' own correctness, the pool's own logic, Stellar
consensus, and wallet security.

## 3. Findings

Severity follows the usual scale: Critical, High, Medium, Low, Informational.

| ID | Severity | Title | Status |
|---|---|---|---|
| F-01 | Medium | One staleness limit for every source made the live guard refuse every asset | Fixed |
| F-02 | Low | The keeper workflow never ran, so baselines weren't kept | Partly fixed |
| F-03 | Low | A source that uses up the transaction's CPU budget can make reads fail | Acknowledged |
| F-04 | Low | Changing the admin is one step | Acknowledged |
| F-05 | Low | Chainlink decimals can't be checked on chain | Acknowledged |
| F-06 | Low | Source independence isn't enforced | Acknowledged |
| F-07 | Informational | An old baseline is skipped once every source agrees | By design |
| F-08 | Informational | The timelock itself can be lowered, through the timelock | By design |
| F-09 | Informational | Real moves larger than `max_jump_bps` are refused until the baseline catches up | By design |
| F-10 | Informational | The integration page's attack simulation compared unscaled prices | Fixed |
| F-11 | Low | In a Blend pool, a refusal also blocks liquidations and collateral withdrawals | Acknowledged |
| F-12 | High | A majority of sources could walk the baseline to any price | Fixed |
| F-13 | High | A majority of sources could wait for the baseline to expire | Fixed |
| F-14 | Low | Parallax could give a price too old for a Blend pool to accept | Fixed |
| F-15 | Low | One source that stays dead freezes the baseline | Acknowledged |

### F-01: One staleness limit for every source made the live guard refuse every asset (Medium, fixed)

**What happened.** The first testnet deployment used the guard's 10-minute
`max_age` for every source. On testnet, RedStone and Chainlink publish about
once an hour, so their readings were between about 40 minutes and two hours old. With
only Reflector fresh, every asset failed the quorum and `lastprice` returned
`None`, although the three prices agreed (BTC read 46,653, 46,706 and 46,558).

**Impact.** No funds at risk, since a refusal is the safe answer, but a pool on
this guard couldn't borrow at all. Availability is part of what a price guard
promises.

**Fix.** `Source` gained `max_age`, where 0 means "use the guard's limit".
`feeds::validate` rejects a limit over 24 hours (`MAX_SOURCE_AGE`; see F-14),
and the guard uses each source's own limit. The deploy script sets Reflector to
the guard's 10 minutes and RedStone and Chainlink to 24 hours. Test: `each_source_can_have_its_own_staleness_limit`. After the
redeploy, all four live assets stored a baseline and a keeper pass accepted
them.

### F-02: The keeper workflow never ran, so baselines weren't kept (Low, partly fixed)

**What happened.** `.github/workflows/keeper.yml` used `hashFiles()` in a
job-level `if`, which GitHub Actions doesn't allow there, so the workflow failed
before any step.

**Impact.** Without checkpoints the baseline grows old. It still binds while any
source dissents (F-13), but a real move away from it takes longer to follow. See
F-07 and F-09.

**Fix.** The check moved into a step whose output gates the later steps, and
the schedule moved to minutes 7, 22, 37 and 52, away from the busy top of the
hour. The workflow now succeeds, and its first scheduled run was at
2026-12-16 02:59 UTC.

**Why only partly.** GitHub runs scheduled workflows on a best-effort basis and
skips many of them, so "every 15 minutes" is the request, not what happens: in
the first 20 hours one scheduled run fired. A pool that relies on the jump
check needs a keeper it runs itself (`services/keeper`), with this workflow as a
backup.

### F-03: A source that uses up the transaction's CPU budget can make reads fail (Low, acknowledged)

`try_` calls catch a source's panic or error, but not a source that consumes
the whole transaction budget, because running out of budget ends the whole
transaction. A source contract written to do that would make `lastprice` fail
for its asset.

**Mitigation.** Sources are chosen by the admin, are well-known oracle
contracts, and any change to an existing asset's sources is timelocked. The
failure mode is a refusal, not a wrong price. A deployment should list only
oracle contracts it has reviewed.

### F-04: Changing the admin is one step (Low, acknowledged)

`Change::Admin(address)` sets the new admin on `execute` without the new
address accepting. A typo would leave the guard with an admin nobody controls.

**Mitigation.** The change waits for the timelock and emits `proposed`, so a
wrong address can be cancelled before it takes effect. **Recommendation** for
mainnet: a two-step handover where the new admin must accept.

### F-05: Chainlink decimals can't be checked on chain (Low, acknowledged)

SEP-40 sources are checked against the oracle's `decimals()` and RedStone must
use 8, but the Chainlink proxy is read with the decimals given in the source
settings. Wrong decimals would scale that source's price by a power of ten.

**Mitigation.** A mis-scaled source is far outside `max_spread_bps` from the
median and is dropped as an outlier (P2), so it can't move the answer; the
admin sees `outlier` events. Source changes are timelocked.

### F-06: Source independence isn't enforced (Low, acknowledged)

`check_sources` rejects duplicate labels and duplicate feed addresses, but it
can't tell whether two different oracles read the same underlying market. Two
oracles that both follow one thin DEX are one source in practice and could form
a quorum together.

**Mitigation.** The baseline check (P3) still limits how fast such a pair can
move the price. Choosing independent sources is the deployer's job;
`docs/oracles.md` lists the providers on Stellar and what each one reads.

### F-07: An old baseline is skipped once every source agrees (Informational, by design)

If nobody calls `checkpoint` for longer than `baseline_max_age` (1 day by
default) and every source is fresh and agrees, `lastprice` skips the baseline
check, and the next `checkpoint` replaces the baseline without clamping. This
lets a guard recover by itself, but it means P3a, the speed limit on sources
that all move together, depends on someone checkpointing. P3 doesn't: while any
source dissents or is missing, the baseline binds at any age.

**Mitigation.** `checkpoint` is permissionless, the keeper asks for a run every
15 minutes from GitHub Actions (F-02), and P1 and P2 still apply.

### F-08: The timelock itself can be lowered, through the timelock (Informational, by design)

`Change::Timelock(0)` is accepted. It waits for the current timelock and emits
`proposed` like any change, so pools see it coming, but after it executes later
changes take effect at once. **Recommendation** for mainnet: a minimum timelock.

### F-09: Real moves larger than `max_jump_bps` are refused until the baseline catches up (Informational, by design)

A genuine 30% move within one window is refused until `checkpoint` has walked
the baseline to it, at most `max_jump_bps` per `resolution`, which needs every
source to report the move (F-15). That pauses
borrowing during extreme moves, which is the intended trade. A deployment that
prefers liveness can raise `max_jump_bps` or set it to 0 through the timelock.

### F-10: The integration page's attack simulation compared unscaled prices (Informational, fixed)

The web app's attack simulation computed the deviation from display values
instead of the 7-decimal values the contract uses. Display only, no contract
impact. Fixed by computing it with `deviationBps(toScaled(...))`.

### F-11: In a Blend pool, a refusal also blocks liquidations and collateral withdrawals (Low, acknowledged)

**What happens.** Blend v2's pool calls `lastprice` and unwraps the result, so
when Parallax answers `None` every pool action that needs that asset's price
fails: borrowing, withdrawing collateral and liquidating. Repaying doesn't need
a price and still works. `blend_pool_on_parallax_pauses_when_two_feeds_are_pushed`
in `contracts/parallax/src/test/blend.rs` shows all three against Blend's own
pool wasm.

**Impact.** While the sources disagree, unhealthy positions in that asset can't
be liquidated, so a long refusal during a real crash could leave bad debt. A
wrong price would be worse, which is why Parallax refuses, but the pause has a
cost.

**What limits it.** A refusal lasts only while the sources disagree or the
price is outside `max_jump_bps` of the baseline. A checkpoint every
`resolution` walks the baseline toward a real move (F-09), and the admin can
widen `max_jump_bps` through the timelock. A pool's risk team should pick
`max_jump_bps` and the checkpoint rate with this in mind.

### F-12: A majority of sources could walk the baseline to any price (High, fixed)

**What happened.** `checkpoint` stored any accepted price, clamped to
`max_jump_bps` from the old baseline. "Accepted" needed only a quorum, so two
pushed sources out of three could raise the baseline 20% every five minutes
while the honest third was dropped as an outlier. Each step was small enough to
pass, and anyone may call `checkpoint`.

**Proof.** A test against Blend's own pool held two of three feeds at $107 and
called `checkpoint` whenever it was allowed. After 25 calls, 130 minutes in,
the pool on Parallax lent the attacker 950,000 of its 1,000,000 DUSDC. This was
in the code deployed on 14 and 16 December 2026, on testnet only.

**Fix.** `checkpoint` now needs every configured source to be fresh and to
agree, and fails with `NotUnanimous` otherwise. A majority may still price an
asset within `max_jump_bps` of the baseline, so one bad or late source doesn't
pause a pool, but it can't change what the guard remembers. The same attack run
for seven days gets nothing:
`blend_pool_on_parallax_outlasts_two_liars_for_a_week`. The most two sources can
do is a one-time 20%, which a 75% collateral factor absorbs:
`two_liars_inside_the_jump_limit_cannot_leave_bad_debt`.

**What remains.** If every source lies together, nothing contradicts them. The
baseline still follows at most 20% per five minutes, so the February price would
need more than two hours: `every_source_lying_together_is_the_limit`.

### F-13: A majority of sources could wait for the baseline to expire (High, fixed)

**What happened.** `lastprice` skipped the jump check once the baseline was
older than `baseline_max_age`, or when none was stored. If no checkpoint
succeeded for a day, for example because GitHub skipped the keeper's runs
(F-02), two pushed sources out of three were accepted at any price at once.

**Fix.** A baseline older than `baseline_max_age` gives way only when every
source agrees on the new price. While any source dissents or is missing, it
binds at any age (`a_disputed_baseline_never_expires`). With no baseline stored,
every source must agree, or the verdict is `NoBaseline`
(`without_a_baseline_every_source_must_agree`).

### F-14: Parallax could give a price too old for a Blend pool to accept (Low, fixed)

**What happened.** Blend pools reject any price older than 24 hours with error
1210. Parallax reports the oldest reading it used, and the deploy script let
RedStone and Chainlink be 24 hours and 10 minutes old, so in those last ten
minutes `lastprice` answered and the pool still failed.

**Fix.** `MAX_SOURCE_AGE` is 24 hours, for each source and for the guard, and
the deploy script uses it. Test: `blend_accepts_the_oldest_price_parallax_gives`.

### F-15: One source that stays dead freezes the baseline (Low, acknowledged)

This is the cost of F-12's fix. If one source stops publishing for good, the
others still price the asset, but no new baseline can be stored, so once the
real price has moved more than `max_jump_bps` the asset is refused.

**Mitigation.** The failure is a refusal, never a wrong price, and it shows:
`check` reports the dead source and `checkpoint` fails with `NotUnanimous`. The
admin can replace the source through the timelock, which also clears the
baseline. An integrating team should alert on a source that stays stale.

## 4. Checks run

| Check | Result |
|---|---|
| `cargo fmt --all -- --check` | Clean |
| `cargo clippy --all-targets -- -D warnings` | Clean |
| `cargo test --workspace` | 52 guard, math, Blend and error-code tests, 4 arena tests and the mock oracle's test pass |
| `cargo test -p arena -- --ignored` | The arena's test on the compiled contracts passes |
| `npm test` | 26 client and 4 keeper tests pass |
| `npm run typecheck` | No errors |
| `npm audit` | 0 vulnerabilities, with `semver` pinned to a fixed version through `overrides` (GHSA-rfgr-cjwv-66j6, pulled in by the wallet package) |
| Secret scan of the full git history (Stellar secret seeds, private keys, API keys) | Nothing found |
| Live testnet run | All four assets accepted; attack replay recorded on chain |
| Replay against Blend's own pool wasm | Pool on one feed drained; pool on Parallax refuses the same borrow; two pushed feeds pause the pool |

Release builds keep `overflow-checks = true`.

## 5. Keys and secrets

- No secret is stored in the repository or in GitHub Actions secrets.
- Every testnet deploy and every keeper pass uses a new key funded by
  Friendbot, which holds only testnet lumens and is discarded after the run.
- `.env.example` leaves `KEEPER_SECRET` empty; `.env` is git-ignored.
- The web app never asks for or stores a user's secret key. `checkpoint` is
  signed in the user's Varial wallet (formerly Freighter). The *Be the liar* page
  makes its own throwaway testnet key, keeps it in memory only, and loses it when
  the tab closes.

## 6. Recommendations before mainnet

1. An independent audit of `contracts/parallax`.
2. A two-step admin handover (F-04) and a minimum timelock (F-08).
3. A reviewed list of source contracts per asset, checked for independence
   (F-03, F-06).
4. A keeper hosted by the integrating team, with monitoring of `refused` and
   `outlier` events, and the GitHub Action as a backup (F-07).
5. Dependency monitoring (Dependabot or `cargo audit`) on the repository.

To report a security issue, see [`SECURITY.md`](SECURITY.md).
