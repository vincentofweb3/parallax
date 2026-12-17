import { useState } from "react";

import { DEFAULT_CONFIG, ReadStatus, Verdict, evaluate, toScaled } from "@parallax-oracle/client";

import { Orbit, type OrbitBody } from "../components/Orbit";
import { Reveal } from "../components/Reveal";
import { PARALLAX_DECIMALS } from "../lib/feeds";
import { usd, pct } from "../lib/format";
import { useInterval } from "../lib/hooks";
import { deployment } from "../lib/network";
import { href } from "../lib/router";

const HERO_SOURCES = ["Reflector", "RedStone", "Chainlink"];

/** The hero's illustration: three mock feeds; every 12 s RedStone drifts 6.4% for three seconds. */
function heroRead(t: number) {
  const now = 1_771_761_600 + t;
  const drift = t % 12 >= 8 && t % 12 <= 10;
  const base = 94_210 + Math.sin(t / 3) * 60;
  const values = [base - 18 + ((t * 7) % 3) * 9, drift ? base * 1.064 : base + 14, base + ((t * 5) % 3) * 7];
  const raw = values.map((v, i) => ({
    label: HERO_SOURCES[i],
    price: toScaled(v.toFixed(PARALLAX_DECIMALS), PARALLAX_DECIMALS),
    timestamp: now - 20 - i * 15,
  }));
  return { values, report: evaluate(raw, DEFAULT_CONFIG, now) };
}

/** The eight-second loop, with the replay's numbers. */
const LOOP_STAGES = [
  "Market at $1.06",
  "Market at $1.06",
  "Attacker pushes the thin market",
  "The thin feed reads $107",
  "Borrow against inflated collateral",
  "Borrow against inflated collateral",
  "Market falls back",
  "Market falls back",
];

function loop(k: number) {
  const pushed = k >= 2 && k <= 5;
  const drained = k >= 4;
  return {
    feed: pushed ? "$107.00" : "$1.06",
    pushed,
    stage: LOOP_STAGES[k],
    naiveLiquidity: drained ? "0" : "1,000,000",
    naiveWidth: drained ? "0%" : "100%",
    drained,
    naiveMessage: drained ? (k >= 6 ? "Bad debt left behind" : "borrow() approved") : pushed ? "Trusts the pushed price" : "Healthy",
    guardMessage: pushed
      ? k >= 4
        ? "borrow() refused · priced at $1.06"
        : "thin feed dropped · median of 2"
      : k >= 6
        ? "Untouched · 0 lost"
        : "Healthy · median of 3",
  };
}

export function Landing() {
  const [t, setT] = useState(0);
  useInterval(() => setT((v) => v + 1), 1000);

  const hero = heroRead(t);
  const r = hero.report;
  const bodies: OrbitBody[] = r.readings.map((reading, i) => ({
    label: reading.label,
    distance: reading.status === ReadStatus.Outlier ? 1 : Math.min(1, reading.deviationBps / 200) * 0.4 + i * 0.05,
    tone: reading.status === ReadStatus.Outlier ? "drift" : "ok",
  }));
  const accepted = r.verdict === Verdict.Accepted;
  const outlier = r.readings.find((x) => x.status === ReadStatus.Outlier);
  const step = loop(t % 8);

  return (
    <>
      <section className="hero wrap">
        <div className="hero__glow" aria-hidden="true" />
        <div className="hero__copy rise">
          <p className="eyebrow">Price guard for Stellar lending</p>
          <h1>A price your pool can trust, or no price at all.</h1>
          <p className="lead">
            Parallax reads Reflector, RedStone and Chainlink, takes the median, and remembers the last price they all agreed
            on. If a majority ever lies together, it gives no price, and the pool pauses instead of being drained.
          </p>
          <div className="hero__actions">
            <a className="btn btn--primary" href={href("liar")}>
              Try to fool it
            </a>
            <a className="btn btn--ghost" href={href("replay")}>
              Watch the attack replay
            </a>
          </div>
          <dl className="hero__stats">
            <div>
              <dt>oracle networks read</dt>
              <dd>3</dd>
            </div>
            <div>
              <dt>same interface Blend calls</dt>
              <dd>SEP-40</dd>
            </div>
            <div>
              <dt>code changes for the pool</dt>
              <dd>0</dd>
            </div>
          </dl>
          <div className="hero__sources">
            Reads from
            <span className="chip">Reflector</span>
            <span className="chip">RedStone</span>
            <span className="chip">Chainlink</span>
            <span className="chip chip--dashed">Pyth · planned</span>
          </div>
        </div>

        <div className="hero__visual rise" style={{ animationDelay: "150ms" }}>
          <Orbit
            bodies={bodies}
            tone={accepted ? "ok" : "bad"}
            label={`Illustration: BTC price ${accepted ? usd(r.price) : "refused"}`}
          >
            <div className="orbit__pair">BTC / USD</div>
            <div className="orbit__price">{accepted ? usd(r.price) : "No price"}</div>
            <div className="orbit__note">
              {outlier
                ? `${outlier.label} ${pct(outlier.deviationBps, 1)} off · dropped`
                : accepted
                  ? `Median of ${r.sourcesUsed} · fresh`
                  : "Sources disagree"}
            </div>
          </Orbit>
          <div className="hero__legend">
            {hero.values.map((v, i) => (
              <span key={HERO_SOURCES[i]}>
                <i className={r.readings[i].status === ReadStatus.Outlier ? "legend-dot legend-dot--drift" : "legend-dot"} />
                {HERO_SOURCES[i]} {usd(toScaled(v.toFixed(2), PARALLAX_DECIMALS))}
              </span>
            ))}
          </div>
          <p className="hero__caption">Illustration with mock prices, judged by the contract's own rules.</p>
        </div>
      </section>

      <section className="wrap loop-section" aria-labelledby="loop-title">
        <Reveal className="loop">
          <div className="loop__head">
            <div className="loop__title">
              <span className="dot loop__dot" aria-hidden="true" />
              <h2 id="loop-title">The attack, in eight seconds</h2>
            </div>
            <span className="mono small muted">
              Loop · demo numbers from the replay · {(t % 8) + 1} / 8 s
            </span>
          </div>
          <div className="loop__progress" aria-hidden="true">
            <span style={{ width: `${(((t % 8) + 1) / 8) * 100}%` }} />
          </div>
          <div className="loop__grid">
            <div className={`loop__card${step.drained ? " loop__card--bad" : ""}`}>
              <div className="mono small muted">Pool on one feed</div>
              <div className="loop__value">{step.naiveLiquidity}</div>
              <div className={`bar${step.drained ? " bar--bad" : ""}`}>
                <span style={{ width: step.naiveWidth }} />
              </div>
              <div className={`loop__msg${step.drained ? "" : step.naiveMessage === "Healthy" ? " is-neutral" : " is-drift"}`}>{step.naiveMessage}</div>
            </div>
            <div className="loop__card loop__card--center">
              <div className="mono small muted">Thin-market feed</div>
              <div className={`loop__feed${step.pushed ? " is-pushed" : ""}`}>{step.feed}</div>
              <div className="small" style={{ color: "var(--ink-2)", marginTop: 10 }}>
                {step.stage}
              </div>
            </div>
            <div className="loop__card loop__card--guard">
              <div className="mono small" style={{ color: "var(--accent)" }}>
                Pool on Parallax
              </div>
              <div className="loop__value" style={{ color: "var(--accent)" }}>
                1,000,000
              </div>
              <div className="bar bar--accent">
                <span style={{ width: "100%" }} />
              </div>
              <div className={`loop__msg${step.pushed ? " is-drift" : " is-ok"}`}>{step.guardMessage}</div>
            </div>
          </div>
          <a className="link loop__link" href={href("replay")}>
            Step through it with transaction links →
          </a>
        </Reveal>
      </section>

      <section className="section section--alt">
        <div className="wrap">
          <p className="eyebrow eyebrow--muted">Why it exists</p>
          <h2>In February, one bad price let an attacker drain about $10.2M from a Stellar lending pool.</h2>
          <div className="grid-auto why" style={{ ["--min" as string]: "280px" }}>
            <Reveal as="article" className="card card--hover">
              <div className="mono small muted">01 · One source</div>
              <div className="why__art" aria-hidden="true">
                <div className="why__pool">pool</div>
                <div className="why__wire" />
                <div className="why__feed" />
              </div>
              <h3>The pool trusted a single feed</h3>
              <p className="muted-2">
                Its oracle priced the collateral, a token called USTRY, from one thin market, with no second opinion to
                compare against.
              </p>
            </Reveal>
            <Reveal as="article" className="card card--hover" delay={100}>
              <div className="mono small" style={{ color: "var(--refused)" }}>
                02 · The attack
              </div>
              <div className="why__art why__art--col" aria-hidden="true">
                <div className="small muted">Pool liquidity</div>
                <div className="bar bar--bad why__drain">
                  <span />
                </div>
                <div className="mono small" style={{ color: "var(--refused)" }}>
                  borrow() approved · $1.06 read as $107
                </div>
              </div>
              <h3>The price was pushed, then borrowed against</h3>
              <p className="muted-2">
                The attacker moved that market about 100 times, posted the inflated collateral and borrowed out the pool.
              </p>
            </Reveal>
            <Reveal as="article" className="card card--hover card--accent" delay={200}>
              <div className="mono small" style={{ color: "var(--accent)" }}>
                03 · Parallax
              </div>
              <div className="why__art why__art--col why__ledger" aria-hidden="true">
                <div>
                  <span>Reflector</span>
                  <span>1.06</span>
                </div>
                <div className="is-bad">
                  <span>Pushed feed</span>
                  <span>107.00</span>
                </div>
                <div>
                  <span>Chainlink</span>
                  <span>1.06</span>
                </div>
                <div className="is-ok">
                  <span>lastprice()</span>
                  <span>1.06</span>
                </div>
              </div>
              <h3>Three witnesses, one verdict</h3>
              <p className="muted-2">
                The pushed feed is far from the median, so Parallax drops it and prices from the two that agree. If two
                feeds lie together, they win the vote, but not the memory: the jump from the last price every source
                agreed on is too big, and no price is given.
              </p>
            </Reveal>
          </div>
          <p className="small muted why__foot">
            Loss figure from public post-mortems of the February 2026 YieldBlox pool incident. The prices on this card are
            the replay's demo numbers.
          </p>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <p className="eyebrow eyebrow--muted">How it works</p>
          <h2>Five checks on every read</h2>
          <div className="checks-flow">
            <div className="checks-flow__line" aria-hidden="true">
              <span />
            </div>
            <ol>
              {[
                ["Read every source", "Each provider through its own interface: SEP-40, Chainlink or RedStone."],
                ["Normalize", "One decimal scale, one timestamp format."],
                ["Drop stale reads", "Need at least two fresh sources to go on."],
                ["Take the median", "One pushed feed can't move the middle."],
                ["Check, then answer", "Spread and baseline checks. Fail either, and no price is given."],
              ].map(([title, body], i) => (
                <Reveal as="li" key={title} delay={i * 80}>
                  <div className={`checks-flow__n${i === 4 ? " is-final" : ""}`}>{i + 1}</div>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </Reveal>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="section section--alt">
        <div className="wrap split">
          <div className="split__text">
            <p className="eyebrow eyebrow--muted">For pool creators</p>
            <h2>One setting when you create the pool</h2>
            <p className="lead">
              Parallax speaks SEP-40, the same oracle interface Blend pools already call. Blend fixes a pool's oracle for
              good when the pool is created, so the choice is made once: deploy the new pool with Parallax and keep
              everything else.
            </p>
            <a className="link" href={href("integrate")} style={{ display: "inline-block", marginTop: 28 }}>
              Read the integration guide →
            </a>
          </div>
          <Reveal className="code split__code">
            <div className="code__bar">
              <span>pool-factory deploy (Blend v2)</span>
            </div>
            <pre>
              <code>
                {"stellar contract invoke --id $POOL_FACTORY -- deploy \\\n"}
                {"  --admin $ADMIN --name \"My USDC pool\" --salt $SALT \\\n"}
                <span className="diff-del">{"- --oracle $SINGLE_FEED_ORACLE \\"}</span>
                <span className="diff-add">{`+ --oracle ${deployment ? deployment.live.parallax.slice(0, 8) + "…" : "$PARALLAX"} \\`}</span>
                {"  --backstop_take_rate 1000000 --max_positions 4 \\\n"}
                {"  --min_collateral 0"}
              </code>
            </pre>
          </Reveal>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <p className="eyebrow eyebrow--muted">Built to be built on</p>
          <h2>Everything another team needs to adopt it</h2>
          <div className="grid-auto adopt" style={{ ["--min" as string]: "230px" }}>
            {[
              ["Soroban contract", "One SEP-40 call from any contract. Rust source and 51 tests in the repo, including the attack against Blend's own pool."],
              ["TypeScript client", "Read prices, reports and refusal events from a dapp or a bot."],
              ["Keeper service", "Stores baselines on schedule and keeps a history of every refusal."],
              ["AGENTS.md + SKILL.md", "So coding agents can integrate it too."],
            ].map(([title, body], i) => (
              <Reveal key={title} className="card card--hover adopt__card" delay={i * 70}>
                <div className="mono small" style={{ color: "var(--accent)" }}>
                  {title}
                </div>
                <p>{body}</p>
              </Reveal>
            ))}
          </div>
          <Reveal className="cta">
            <div>
              <h3>See it refuse a real attack, step by step</h3>
              <p>Two pools, one pushed price. Every step links to its testnet transaction.</p>
            </div>
            <a className="btn btn--primary" href={href("replay")}>
              Start the replay
            </a>
          </Reveal>
        </div>
      </section>
    </>
  );
}
