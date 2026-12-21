import { DEFAULT_CONFIG } from "@parallax-oracle/client";

import { Ext } from "../components/Ext";
import { LieChart } from "../components/LieChart";
import { Recorder } from "../components/Recorder";
import { Rerun } from "../components/Rerun";
import { WorkedRead } from "../components/WorkedRead";
import { pct } from "../lib/format";
import { deployment } from "../lib/network";
import { href } from "../lib/router";

const FILM = "https://youtu.be/vlDoqe1BPMQ";
const WRITE_UP =
  "https://blockaid.io/blog/73-quarantined-how-blockaid-and-stellar-validators-contained-a-10m-price-manipulation-attack";

const limit = pct(DEFAULT_CONFIG.maxJumpBps);

/** From the easiest lie to stop to the one that gets through. */
const LIES = [
  ["One feed of three", "It's dropped. The price stays between the two honest ones.", "Stopped"],
  [
    "Two feeds of three",
    `They win the vote, but a price more than ${limit} from the last one all three agreed on is refused.`,
    `Held to ${limit}`,
  ],
  [
    "Two feeds that keep at it for a week",
    "In our test they tried 201 times. The remembered price never moved, because the third feed never agreed.",
    `Held to ${limit}`,
  ],
  [
    "All three feeds",
    `Nobody is left to disagree. The memory follows them, by at most ${limit} every five minutes, so a lie the size of February's takes about two hours in the open.`,
    "Gets through",
  ],
];

const LIMITS = [
  "A token needs at least two independent feeds.",
  "While there's no price, a Blend pool also holds withdrawals and liquidations that need it. Repaying still works.",
  "Blend fixes a pool's oracle when the pool is created, so only new pools can use Parallax.",
  "It runs on testnet only and has had no outside audit.",
];

const FAQ = [
  [
    "What is a price feed, and why would it lie?",
    "It's a contract that tells other contracts what a token is worth. It rarely lies on purpose. It repeats what a market says, and one trader with enough money can push a small market.",
  ],
  [
    "Do I have to change my pool's code?",
    "No. Parallax answers the same SEP-40 call Blend pools already make. You give the pool Parallax's address when you create it.",
  ],
  [
    "What happens to my pool when there's no price?",
    "New loans against that token stop, and so do withdrawals and liquidations that need its price. People can still repay. The pool picks up again as soon as the feeds agree.",
  ],
  [
    "Won't it block a real crash?",
    "For a while, yes. If every feed reports the crash, the memory follows it by up to 20% every five minutes. If one feed is stuck during the crash, the token has no price until that feed comes back or is replaced.",
  ],
  [
    "How is it different from Blend's oracle aggregator?",
    "Blend's aggregator reads one source for each token and compares each update with the one before, so a price can be walked up in small steps. Parallax compares several sources with each other, and its memory only moves when all of them agree.",
  ],
  [
    "How is it different from XOXNO's price aggregator?",
    "XOXNO Lending checks its prices too: where a token has two sources they must agree, and each token has a price band set by its governance. Parallax measures a lie against the last price every source agreed on instead, so it follows the market without anyone moving it, and a majority can't change it. XOXNO's aggregator is part of its own protocol; Parallax is a SEP-40 oracle any pool can point at.",
  ],
  [
    "Who controls it?",
    "An admin can add a token, and can propose changes to settings or feeds, which wait 24 hours in public before they apply. There is no way to set a price or swap the contract's code.",
  ],
  [
    "What does it cost?",
    "Parallax charges nothing. Asking several feeds uses a bit more of the network's fee than asking one.",
  ],
];

export function Landing() {
  return (
    <div className="landing">
      <section className="opening">
        <div className="wrap opening__text">
          <div>
            <h1>A price your pool can trust, or no price at all</h1>
            <p className="lead">
              Parallax stands between a Stellar lending pool and its price feeds. It asks several, drops the one that's
              lying, and remembers the last price they all agreed on.
            </p>
            <div className="opening__actions">
              <a className="btn btn--primary" href={href("liar")}>
                Try to fool it on testnet
              </a>
              <a className="btn btn--ghost" href={href("replay")}>
                Watch the replay
              </a>
            </div>
          </div>
        </div>
        <Recorder />
      </section>

      <section className="wrap landing__section">
        <div className="landing__split">
          <h2>In February, one lie emptied a lending pool</h2>
          <div className="prose">
            <p>
              The YieldBlox pool on Blend asked a single feed what a token called USTRY was worth. Hardly anyone traded in the
              market behind that feed, so on 22 February 2026 an attacker pushed its price up about 100 times, posted the
              token as collateral and borrowed about $10.2M.
            </p>
            <p>
              The loss figure comes from public post-mortems.{" "}
              <Ext to={WRITE_UP} className="link">
                Read Blockaid's account
              </Ext>
            </p>
          </div>
        </div>
        <Rerun />
      </section>

      <section className="wrap landing__section">
        <div className="landing__split">
          <h2>How it works</h2>
          <div className="prose">
            <p>
              The pool makes the same call it would make to a single feed. Before it gets an answer, Parallax does this, in
              this order.
            </p>
          </div>
        </div>
        <WorkedRead />
        <p className="landing__after">
          The real deployment on testnet reads Reflector, RedStone and Chainlink. Pyth is planned.{" "}
          <a className="link" href={href("feeds")}>
            See what they say right now
          </a>
        </p>
      </section>

      <section className="wrap landing__section">
        <h2>How far a lie gets</h2>
        <LieChart />
        <table className="lies">
          <thead className="visually-hidden">
            <tr>
              <th scope="col">Who lies</th>
              <th scope="col">What happens</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {LIES.map(([who, what, result]) => (
              <tr key={who}>
                <th scope="row">{who}</th>
                <td>{what}</td>
                <td className={result === "Gets through" ? "is-bad" : undefined}>{result}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="limits">
          <h3>Know this before you use it</h3>
          <ul>
            {LIMITS.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="wrap landing__section setting">
        <div>
          <h2>One setting when you create the pool</h2>
          <div className="prose">
            <p>
              Blend pools already call SEP-40 oracles, and Parallax is one. Deploy the new pool with its address and leave the
              rest as it is.
            </p>
            <p>
              The repo also has a TypeScript client, a keeper that stores the remembered price on schedule, and notes for
              coding agents.
            </p>
            <p>
              <a className="link" href={href("integrate")}>
                Read the integration guide
              </a>
            </p>
          </div>
        </div>
        <div className="code">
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
        </div>
      </section>

      <section className="wrap landing__section landing__split">
        <div>
          <h2>Questions</h2>
          <p className="landing__after">
            The technical ones are{" "}
            <a className="link" href={href("docs", "faq")}>
              in the docs
            </a>
          </p>
        </div>
        <div className="asked">
          {FAQ.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="wrap landing__section landing__split last">
        <h2>Two can lie. It remembers.</h2>
        <div className="prose">
          <p>
            You get three feeds, two pools and a throwaway key on Stellar testnet. Make the feeds lie and try to take the
            money.
          </p>
          <div className="opening__actions">
            <a className="btn btn--primary" href={href("liar")}>
              Be the liar
            </a>
            <Ext to={FILM} className="btn btn--ghost">
              Watch the two-minute film
            </Ext>
          </div>
        </div>
      </section>
    </div>
  );
}
