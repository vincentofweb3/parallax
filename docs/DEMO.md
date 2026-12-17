# The demo film: Two liars

**Watch it: [youtu.be/vlDoqe1BPMQ](https://youtu.be/vlDoqe1BPMQ)**

1 minute 54 seconds, 1920x1080, with a short voiceover, on-screen text and music.
Nobody has to record a screen: the app footage is captured by a script from the
live site, and the rest is animation. The voice is synthetic: Kokoro, a
text-to-speech model that runs on the computer that makes the film.

**The idea.** A price oracle is a witness. Ask one, and one liar is enough. Ask
three, and one liar is outvoted. But what if two of them lie? They win the vote.
Parallax still says no, because it remembers the last thing all three agreed on,
and a majority can't rewrite that memory.

Three witnesses stand in a police line-up, each holding a price. When one lies,
its nose grows with the number. Every number below comes from the replay, a test
or a live read. "Live" means captured from the app or stellar.expert, never
redrawn.

| # | Time | Picture | Text on screen | Where it comes from |
|---|---|---|---|---|
| 1 | 0:00 | One witness and a tank of money. The nose grows until it presses LEND, and the tank empties | What is this token worth? · 22 February 2026 · About $10.2M drained | README, "Why" |
| 2 | 0:16 | Two more witnesses step in. OUTVOTED lands on the liar's card | So ask three · One liar is outvoted | Animation |
| 3 | 0:26 | *Be the liar*: `thin_dex` set to $107, then "Take everything from both pools" | Now you be the liar · Same lie, two pools · Drained · Untouched | Live app, real testnet transactions |
| 4 | 0:39 | A second nose grows. Then a card drops in: $1.06 and three thumbprints | What if two of them lie? · Now the liars win the vote · But Parallax remembers | Animation |
| 5 | 0:53 | *Be the liar* with two liars: "No price", and the loan is refused | Two liars. No price. · The vote said $107 · The loan was refused | Live app, real testnet transactions |
| 6 | 1:04 | $107 bounces off the card while the days and tries count up | The liars keep trying · It still says $1.06 · Day 7, 201 tries | Test `blend_pool_on_parallax_outlasts_two_liars_for_a_week` |
| 7 | 1:15 | Three refused steps in the replay list, then one of them on stellar.expert: "Status: Failed" | Every refusal is on the ledger | Live, `deployments/testnet.json` |
| 8 | 1:25 | *Check a pool* on mainnet: the YieldBlox pool, then the USTRY row | The pool that was drained still asks one oracle · Today two networks price that token | Live app, 17 December 2026. [Blockaid's write-up](https://blockaid.io/blog/73-quarantined-how-blockaid-and-stellar-validators-contained-a-10m-price-manipulation-attack) names the same pool address |
| 9 | 1:35 | All three noses are long. Then one shrinks back | If all three lie, no one can tell · If one is honest, the others can't win | README, "What to know" |
| 10 | 1:44 | Logo and link | Two can lie. It remembers. · parallax-2neb.vercel.app/#/liar | |

Small print on the last shot: "Testnet only. Demo tokens with no value. Not
audited. Independent software, not affiliated with, sponsored or endorsed by the
Stellar Development Foundation."

## What the voice says

| # | Voice |
|---|---|
| 1 | What is this token worth? A lending pool asks one price feed. It says a dollar six. In February 2026, that price was pushed to a hundred and seven. About ten million dollars, gone. |
| 2 | So ask three. If one lies, the other two outvote it. |
| 3 | Here's the real app, on Stellar's testnet. Same lie, two pools. The one with a single feed is emptied. The one on Parallax loses nothing. |
| 4 | But what if two of them lie? Now the liars win the vote. Parallax still says no, because it remembers the last price all three agreed on. |
| 5 | Two liars, same attack. The vote says a hundred and seven. Parallax gives no price, and the loan is refused. |
| 6 | They keep trying. Two hundred and one times, across a simulated week. The answer is still a dollar six. |
| 7 | And every refusal is public. A failed transaction on Stellar's testnet. Anyone can open it. |
| 8 | The pool that was drained still asks one oracle. Today, two networks price that same token. |
| 9 | If all three lie, no one can tell. But if one is honest, the others can't win. |
| 10 | Parallax. Two can lie. It remembers. Try being the liar yourself. |

## Rules for the film

- Shots 3, 5, 7 and 8 are captured from the public site after the latest deploy.
  The hashes in shot 7 are in `deployments/testnet.json`. Shots 3 and 5 play on
  contracts the arena deployed for that round.
- The counter in shot 6 follows the test: a try every five minutes for three
  hours, then every hour, so 57 on day 1 and 24 more each day, to 201.
- "Can't win" in shot 9 means what the tests show: while one of three sources is
  honest, the other two can move the price by at most 20%, once, and can't leave
  bad debt at a 75% collateral factor.
- Use only the Parallax logo. No Stellar, Blend or oracle logos.
