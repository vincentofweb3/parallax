# The demo film: Two liars

About two minutes, 1920x1080. On-screen text and music, no voiceover. Nobody has
to record a screen: the app footage is captured by a script from the live site,
and the rest is animation.

**The idea.** A price oracle is a witness. Ask one, and one liar is enough. Ask
three, and one liar is outvoted. But what if two of them lie? They win the vote.
Parallax still says no, because it remembers the last thing all three agreed on,
and a majority can't rewrite that memory.

Every number below comes from the replay, a test, or a live read. "Live" means
captured from the app or stellar.expert, never redrawn.

| # | Time | Picture | Text on screen | Where it comes from |
|---|---|---|---|---|
| 1 | 0:00 | One witness on a dark stage. A pool asks it a question | What is this token worth? · "$1.06" | Animation |
| 2 | 0:09 | The same witness answers again, and the number climbs. The pool empties | 22 February 2026 · "$107" · About $10.2M drained | README, "Why" |
| 3 | 0:22 | Two more witnesses step into the light. One lies and is struck out | Ask three. One liar is outvoted. | Animation |
| 4 | 0:34 | *Be the liar*: `thin_dex` set to $107, then "Take everything from both pools" | Pool on one feed: 0 left · Pool on Parallax: 1,000,000 left | Live app |
| 5 | 0:50 | A second witness turns. Two against one, and the median moves to $107 | But what if two of them lie? | Animation |
| 6 | 1:00 | The memory: one card that reads $1.06, signed by all three | Parallax remembers the last price they all agreed on | Animation |
| 7 | 1:08 | *Be the liar* with two liars: "No price", and the loan is refused | No price. No loan. | Live app |
| 8 | 1:18 | The liars try to change the card. Days pass behind them. The third signature never comes | 7 days. 201 tries. $1.06. | Test `blend_pool_on_parallax_outlasts_two_liars_for_a_week` |
| 9 | 1:30 | The failed transactions on stellar.expert | On Blend's own pool code, on testnet | Live, `deployments/testnet.json` |
| 10 | 1:42 | *Check a pool* on mainnet: the YieldBlox pool, then the USTRY row | The pool that was drained still asks one oracle. Today two price that token. | Live app. [Blockaid's write-up](https://blockaid.io/blog/73-quarantined-how-blockaid-and-stellar-validators-contained-a-10m-price-manipulation-attack) names the same pool address |
| 11 | 1:54 | Three witnesses, two of them dark | If all three lie, no one can tell. If one is honest, the others can't win. | README, "What to know" |
| 12 | 2:02 | Logo and link | Parallax · Be the liar: parallax-2neb.vercel.app | |

Small print on the last shot: "Testnet only. Demo tokens with no value. Not
audited. Independent software, not affiliated with, sponsored or endorsed by the
Stellar Development Foundation."

## Rules for the film

- Shots 4, 7, 9 and 10 are captured after the latest deploy, so every hash and
  address on screen is in `deployments/testnet.json`.
- "Can't win" in shot 11 means what the tests show: while one of three sources is
  honest, the other two can move the price by at most 20%, once, and can't leave
  bad debt at a 75% collateral factor.
- Use only the Parallax logo. No Stellar, Blend or oracle logos.
