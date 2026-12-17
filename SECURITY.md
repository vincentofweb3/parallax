# Security policy

## Status

Parallax is hackathon software deployed on Stellar **testnet** only. It has had
an internal review ([`AUDIT.md`](AUDIT.md)) but no independent audit. Don't use
it to secure real funds.

Two things an integrator should know before anything else: in a Blend pool, a
refusal also pauses liquidations and collateral withdrawals for that asset
(repaying still works; see F-11 in `AUDIT.md`), and the baseline moves only when
every source agrees, so it needs regular `checkpoint` calls and an alert on any
source that stays stale (F-07, F-15).

## Supported versions

| Version | Supported |
|---|---|
| `main` | Yes |
| Anything else | No |

## Reporting a vulnerability

Please report security issues privately, not in a public issue or pull request.

1. Open the repository's **Security** tab and choose **Report a vulnerability**
   (GitHub's private vulnerability reporting).
2. If that option isn't shown, open an issue titled "Security report" with no
   details, and the maintainer will arrange a private channel.

Include what you found, the contract or file and function, how to reproduce it
(a failing test is ideal), and what an attacker could gain. You'll get an
acknowledgement, and once a fix is ready the finding will be added to
`AUDIT.md` with credit if you'd like it.

## What counts

In scope: `contracts/parallax`, `packages/parallax-js`, `services/keeper`, the
deploy scripts and the GitHub workflows.

Examples of what matters most:

- a way to make `lastprice` return a price that a quorum of fresh sources
  doesn't agree on;
- a way past the baseline jump check, or a way to move the baseline while any
  source disagrees;
- a way to change settings without the admin or before the timelock;
- a way to make the guard panic on a read;
- a secret or key committed anywhere in the repository or its history.

Out of scope: the demo contracts' own economics (`mock-oracle`, `mini-lend`, `arena`),
the oracles themselves, testnet outages, and issues that need the admin key.
