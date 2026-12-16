# Demo video script

About 2 minutes 50 seconds, roughly 420 words of voiceover, read at an easy pace.
Every screen below is real: the live app at parallax-2neb.vercel.app, stellar.expert
and the GitHub repo. Nothing needs a wallet.

**How to read this:** each scene has the time, what's on screen, any text to put on
screen, and what you say. "Record" means a screen recording of the live site. "Build"
means a motion-graphics scene you make in Remotion or Hyperframe.

---

## Scene 1: The hook (0:00 to 0:18)

**On screen (build):** black screen. A price number counts up fast from $1.05 to
$106.73, then turns red. Then "$10.2M drained" fades in under it.

**Text on screen:** "Feb 22, 2026 · one price feed · $1.05 → $107"

**Say:**
> On February 22nd, one price feed on Stellar jumped from about a dollar to about
> a hundred and seven dollars. An attacker borrowed against that number and drained
> about ten million dollars from a lending pool. The pool's code worked fine. It
> just trusted one feed.

---

## Scene 2: What Parallax is (0:18 to 0:42)

**On screen (build):** a simple diagram. A box "Lending pool" on the left, an arrow
to "Parallax" in the middle, three arrows from Parallax out to "Reflector",
"RedStone" and "Chainlink". Then one of the three turns red and fades out, and the
arrow to the pool stays green.

**Text on screen:** "One address. Three oracles. No price when they disagree."

**Say:**
> Parallax is a price guard for Stellar lending pools. A pool calls it exactly like
> a normal oracle, with one address and no code changes. Behind that call, Parallax
> asks Reflector, RedStone and Chainlink, takes the middle answer, and throws out
> anything stale or far off. If the sources don't agree, or the price jumps too far,
> it gives no price at all, and the pool pauses instead of being drained.

---

## Scene 3: It's live (0:42 to 1:08)

**On screen (record):** open the **Live feeds** page. Hover over the BTC price, then
the Sources table, then the four checks with green ticks. Press **Push RedStone 6%
off** and let the orbit show the point drifting out. Then press **Let Chainlink go
stale**.

**Text on screen:** "Live on Stellar testnet"

**Say:**
> This is the contract running on Stellar testnet right now. Here's each oracle's
> price, how old it is, and how far it sits from the middle. These four checks are
> the contract's own answer. If I push one feed six percent off, Parallax drops it
> and keeps going. If one goes stale, it's ignored. These buttons only simulate in
> the page; the real contract isn't touched.

---

## Scene 4: The attack, replayed on Blend's own pool (1:08 to 1:55)

**On screen (record):** open **Attack replay**. Press **Play** and let it run to
step 6, so the left pool empties and the right one stays full. Then scroll down to
**The same attack on Blend's own pool**. Click the drain transaction (7d1f…8f5b) and
show it on stellar.expert for two seconds. Come back and point at the refused borrow
and the honest 9,000 DUSDC loan.

**Text on screen:** "Blend's own pool contracts · testnet · demo tokens"

**Say:**
> To prove it, I rebuilt the February attack on testnet, using Blend's own pool
> contracts, the same code Blend runs on testnet. Two pools, same deposits. One
> reads a single feed, the other reads Parallax. The attacker pushes the price a
> hundred times higher. The pool on one feed lends out nine hundred and fifty
> thousand. Every step is a real transaction you can open. The pool on Parallax
> refuses the same borrow with Blend's own error, but an honest loan still goes
> through. And when two feeds are pushed together, Parallax compares against its
> stored price, refuses, and the pool pauses. People can still repay.

---

## Scene 5: How a pool uses it (1:55 to 2:15)

**On screen (record):** open **Integrate**. Show the code box with the one oracle
address. Press **Use Blend's testnet pool** under *Check a pool* and show which
oracle it trusts.

**Text on screen:** "Switching = one address"

**Say:**
> For a pool team, switching is one address when the pool is created. This page even
> reads a real Blend pool and shows which oracle it trusts today.

---

## Scene 6: Built properly, and honest about limits (2:15 to 2:40)

**On screen (record):** the GitHub repo. Scroll the README's **Evidence** table, then
the green CI badge, then open `AUDIT.md` and scroll the findings table.

**Text on screen:** "70 tests · CI on every push · internal review"

**Say:**
> The repo has seventy automated tests, including the attack against Blend's pool
> code, CI on every push, and a dated log of every check. I'm upfront about the
> limits too. There's no outside audit yet, it's testnet only, each asset needs at
> least two oracles, and while Parallax refuses, a Blend pool also pauses
> liquidations for that asset. That's all written down.

---

## Scene 7: Close (2:40 to 2:52)

**On screen (build):** the Parallax logo, then the two links.

**Text on screen:**
- github.com/vincentofweb3/parallax
- parallax-2neb.vercel.app
- small print at the bottom: "Independent software, not affiliated with, sponsored or
  endorsed by the Stellar Development Foundation."

**Say:**
> Parallax is for anyone creating a lending pool on Stellar, especially pools that
> list thinner assets. Next comes Pyth as a fourth source, an outside audit, and
> mainnet. One feed was enough to drain a pool. With Parallax, it isn't.

---

## Before you record

- **Theme:** record in one theme throughout. Light reads better on most video
  players; dark looks sharper. Pick one.
- **Window:** 1440 by 900 or larger, browser zoom at 100%, bookmarks bar hidden.
- **Order:** open Live feeds about a minute before recording, so the chart has a few
  reads on it.
- **Replay page:** press Restart before you press Play, so it starts from step 1.
- **Logos:** use only the Parallax logo. Don't add Stellar's logo or anything that
  looks like it.
- **Numbers to say exactly:** about $10.2M drained, $1.05 to $107, 950,000 DUSDC,
  9,000 DUSDC honest loan, 70 tests.
- **If you go over 3 minutes:** cut Scene 5 first. Scenes 4 and 6 matter most to
  the judges.
