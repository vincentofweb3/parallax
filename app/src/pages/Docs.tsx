import { useEffect, useMemo, useState } from "react";

import { DEFAULT_CONFIG, TESTNET_ORACLES } from "@parallax-oracle/client";

import { CodeBlock } from "../components/CodeBlock";
import { ContractLink, Ext, TxLink } from "../components/Ext";
import { duration, pct } from "../lib/format";
import { REPO_URL, deployment } from "../lib/network";
import { href } from "../lib/router";

const SECTIONS: [string, string][] = [
  ["overview", "Overview"],
  ["read", "How a read works"],
  ["checks", "Checks and thresholds"],
  ["events", "Events"],
  ["admin", "Settings and timelock"],
  ["keeper", "Baselines and the keeper"],
  ["status", "What's built, what's demo"],
  ["deployed", "Deployed contracts"],
  ["faq", "Questions"],
];

const TIMELOCK = 86_400;

const EVENTS_CODE = `// Emitted by lastprice() when it gives no price.
#[contractevent(topics = ["refused"])]
pub struct Refused {
    #[topic] pub asset: Asset,
    pub verdict: Verdict,  // NoQuorum | Disagreement | BaselineJump | NoBaseline | UnknownAsset
    pub fresh: u32,        // fresh sources it had
}

// Emitted when one source was ignored but the rest still agreed.
#[contractevent(topics = ["outlier"])]
pub struct OutlierDropped {
    #[topic] pub asset: Asset,
    pub label: Symbol,       // e.g. redstone
    pub deviation_bps: u32,  // how far from the median
}

// Also: baseline, asset_added, proposed, executed, cancelled.`;

const CHECK_CODE = `check(asset) -> Report {
    verdict: Accepted | UnknownAsset | NoQuorum | Disagreement | BaselineJump | NoBaseline,
    price, timestamp, sources_used, outliers, baseline,
    readings: [{ label, price, timestamp, status, deviation_bps }],
}`;

const FAQ: [string, string][] = [
  [
    "Why drop the odd source out instead of refusing?",
    "With three sources, one pushed feed sits far from the other two. Dropping it and pricing from the two that still agree keeps the pool working through a single bad feed, which is the attack that hit in February. When fewer than two agree, Parallax refuses. A guard can be switched to refuse on any outlier by a timelocked change.",
  ],
  [
    "What if two sources are wrong together?",
    "They win the vote, so the median follows them, but they can't change what Parallax remembers. A price more than 20% from the baseline is refused, and the baseline moves only when every source agrees, so it holds for as long as one honest source keeps disagreeing. Within 20%, the two can shift the price, but not repeatedly. You can try it on the Be the liar page.",
  ],
  [
    "What if every source lies together?",
    "Then there is no honest source left to disagree, and no oracle guard can tell. Parallax still refuses the jump and lets the baseline follow at most 20% every 5 minutes, which gives people time to react: the pushed price in the replay would take at least two hours. This is why the sources have to be independent.",
  ],
  [
    "Doesn't the baseline check block real crashes?",
    "It pauses borrowing until the baseline catches up. In a real crash every source reports the new price, so anyone can call checkpoint(), once per 5 minutes, and each call moves the baseline up to 20% towards it. If one source is stuck or offline during the crash, the baseline waits until that source is back or the admin replaces it through the timelock. That is the cost of not letting a majority rewrite it.",
  ],
  [
    "What happens to a pool when there is no price?",
    "Calls that need a price for that asset fail, so new borrows against it stop. In the demo pool, borrowing returns OraclePriceUnavailable. The pool resumes as soon as the sources agree again.",
  ],
  [
    "Does it cost more to call than one oracle?",
    "Yes, a little: one read becomes two or three cross-contract reads plus the median. It is still a single call from the pool's side.",
  ],
  [
    "Can the admin change prices?",
    "No. The admin can add a new asset, and propose changes to settings, sources or the admin itself. Every change waits out the timelock in public before anyone can execute it, and there is no upgrade function.",
  ],
];

export function Docs({ section }: { section: string | null }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(0);
  const [active, setActive] = useState(section ?? "overview");
  const hits = useMemo(() => SECTIONS.filter(([, label]) => label.toLowerCase().includes(q.trim().toLowerCase())), [q]);

  // Highlight the section in view.
  useEffect(() => {
    const els = SECTIONS.map(([id]) => document.getElementById(id)).filter((e): e is HTMLElement => e !== null);
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: "-20% 0px -70% 0px" },
    );
    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  const replay = deployment?.replay ?? null;
  const c = DEFAULT_CONFIG;

  return (
    <div className="wrap docs">
      <aside className="docs__menu" aria-label="Documentation sections">
        <label className="visually-hidden" htmlFor="docs-search">
          Search the docs
        </label>
        <input
          id="docs-search"
          className="input"
          placeholder="Search the docs"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <ul>
          {hits.map(([id, label]) => (
            <li key={id}>
              <a href={href("docs", id)} aria-current={active === id ? "true" : undefined}>
                {label}
              </a>
            </li>
          ))}
        </ul>
        {hits.length === 0 && <p className="small muted">No section matches.</p>}
      </aside>

      <article className="docs__body">
        <header className="page-head">
          <p className="eyebrow">Documentation</p>
          <h1>Parallax docs</h1>
          <p className="lead">How the guard decides, what it refuses, and what is finished today.</p>
        </header>

        <section id="overview">
          <h2>Overview</h2>
          <p>
            Parallax is a Soroban contract that sits between a lending pool and several price oracles. It implements
            SEP-40, so a pool calls it exactly as it would call one oracle. Behind that call it reads Reflector, RedStone
            and Chainlink, and gives the pool a price only when enough of those sources are fresh and agree.
          </p>
          <p>
            When they don't, Parallax returns no price. A pool with no price stops new borrows for that asset, which is the
            safe failure.
          </p>
          <div className="diagram" role="img" aria-label="A lending pool calls Parallax, which reads three oracle adapters">
            <div className="diagram__box">
              <strong>Lending pool</strong>
              <span className="mono small">lastprice(asset)</span>
            </div>
            <div className="diagram__arrow" aria-hidden="true" />
            <div className="diagram__box diagram__box--accent">
              <strong>Parallax guard</strong>
              <span className="mono small">median + checks</span>
            </div>
            <div className="diagram__fan" aria-hidden="true" />
            <div className="diagram__sources">
              <div className="diagram__box">Reflector · SEP-40</div>
              <div className="diagram__box">RedStone · adapter</div>
              <div className="diagram__box">Chainlink · proxy</div>
            </div>
          </div>
          <p className="small muted">The pool makes one SEP-40 call. Parallax reads each source through that source's own interface.</p>
        </section>

        <section id="read">
          <h2>How a read works</h2>
          <ol className="docs__steps">
            <li>Read each configured source through its interface: SEP-40 lastprice, Chainlink latest_round, or RedStone read_price_data_for_feed. A source that errors counts as unavailable.</li>
            <li>Convert every price to 7 decimals and every timestamp to Unix seconds. A price at or below zero, or dated more than 60 seconds in the future, is invalid.</li>
            <li>Leave out any read older than the staleness limit. Stop with NoQuorum if fewer than the quorum remain.</li>
            <li>Take the median of what's left. Any source further than the spread limit from it is an outlier.</li>
            <li>Drop the outliers if enough sources still agree (the default), or refuse on any outlier if the guard is set to. Take the median of the agreeing sources.</li>
            <li>Compare that median with the baseline, the last price every source agreed on. If it moved more than the jump limit, refuse with BaselineJump. With no baseline stored, every source must agree, or refuse with NoBaseline. Otherwise answer, with the timestamp of the oldest agreeing source.</li>
          </ol>
          <CodeBlock file="read-only explanation of any read" code={CHECK_CODE} />
          <p className="small muted">
            <code>check()</code> runs the same logic as <code>lastprice()</code> and returns every reading with its status,
            so dashboards can show exactly why.
          </p>
        </section>

        <section id="checks">
          <h2>Checks and thresholds</h2>
          <p>One set of settings applies to every asset on a guard. These are the values on the testnet deployment.</p>
          <div className="table-wrap panel">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Check</th>
                  <th scope="col">Setting</th>
                  <th scope="col">Trips when</th>
                  <th scope="col">Verdict</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Quorum</td>
                  <td className="num">{c.minQuorum} sources</td>
                  <td>Fewer fresh sources remain than the quorum</td>
                  <td className="mono small">NoQuorum</td>
                </tr>
                <tr>
                  <td>Staleness</td>
                  <td className="num">{duration(c.maxAge)}</td>
                  <td>
                    A source's last update is older than this, or than the source's own limit. RedStone and Chainlink
                    only write on a heartbeat while the price is steady, so each gets a longer limit, at most 24 hours: the
                    oldest price a Blend pool accepts. A stale source is left out, not fatal by itself.
                  </td>
                  <td className="mono small">(source: Stale)</td>
                </tr>
                <tr>
                  <td>Spread</td>
                  <td className="num">{pct(c.maxSpreadBps)}</td>
                  <td>A fresh source is further than this from the median. With the default policy it is dropped; refused if fewer than the quorum agree.</td>
                  <td className="mono small">Disagreement</td>
                </tr>
                <tr>
                  <td>Baseline jump</td>
                  <td className="num">
                    {pct(c.maxJumpBps)}
                  </td>
                  <td>
                    The median moved more than this from the stored baseline. After {duration(c.baselineMaxAge)} an old
                    baseline gives way, but only if every source agrees.
                  </td>
                  <td className="mono small">BaselineJump</td>
                </tr>
                <tr>
                  <td>No baseline yet</td>
                  <td className="num">every source</td>
                  <td>Nothing is stored to compare with, and at least one source is missing or disagrees</td>
                  <td className="mono small">NoBaseline</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="note">
            The outlier policy defaults to <strong>Drop</strong>: when one source is off and the others agree, Parallax
            ignores it and answers. Set it to <strong>Refuse</strong> to give no price whenever any fresh source disagrees.
          </p>
        </section>

        <section id="events">
          <h2>Events</h2>
          <p>Every refusal and every dropped outlier emits an event, so dashboards and alerts can say exactly why a price was withheld.</p>
          <CodeBlock file="contracts/parallax/src/events.rs" code={EVENTS_CODE} />
          <p className="small muted">
            Reads of <code>lastprice()</code> inside a pool's transaction record these events on chain. The TypeScript
            client decodes them with <code>fetchEvents()</code>, and the keeper keeps a longer history than RPC's window.
          </p>
        </section>

        <section id="admin">
          <h2>Settings and timelock</h2>
          <p>
            Sources and thresholds change only through the admin, and every change waits out a timelock ({duration(TIMELOCK)}{" "}
            on testnet) before it applies. Anyone can see a pending change on chain with <code>pending()</code>, and anyone
            can call <code>execute()</code> once the wait is over.
          </p>
          <ul className="ticks">
            <li><code>propose(change)</code>: settings, an asset's sources, removing an asset, a new admin, or a new timelock. One change at a time.</li>
            <li><code>cancel()</code>: the admin can withdraw a pending change.</li>
            <li><code>add_asset(asset, sources)</code>: immediate, but only for an asset that isn't guarded yet, so existing prices can't be swapped quietly.</li>
            <li>There is no upgrade function. Changing the code means a new contract that pools must opt into.</li>
          </ul>
        </section>

        <section id="keeper">
          <h2>Baselines and the keeper</h2>
          <p>
            The baseline is the last price <strong>every</strong> source agreed on, stored by <code>checkpoint(asset)</code>.
            Anyone can call it, at most once per 5 minutes per asset. If even one source is stale, missing or disagrees, the
            call fails with NotUnanimous and the old baseline stays. A majority can price an asset near the baseline, but it
            can't move the baseline, so sources pushed together can't walk it up step by step. While the old baseline is
            under {duration(c.baselineMaxAge)} old, a new one may move it by at most {pct(c.maxJumpBps)}.
          </p>
          <p>
            The keeper in <code>services/keeper</code> calls checkpoint on schedule for every guarded asset, records refusal
            and outlier events, and serves them at <code>/status</code> and <code>/events</code>. In the repo it also runs as
            a scheduled GitHub Action.
          </p>
        </section>

        <section id="status">
          <h2>What's built, what's demo</h2>
          <div className="table-wrap panel">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Part</th>
                  <th scope="col">State</th>
                  <th scope="col">Notes</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Guard contract and checks</td>
                  <td><span className="status status--ok">Built · 52 tests</span></td>
                  <td>Rust, soroban-sdk 30. Tests cover every verdict, the timelock and the attack on Blend's own pool code.</td>
                </tr>
                <tr>
                  <td>Reflector, RedStone and Chainlink reads</td>
                  <td>
                    <span className={`status ${deployment ? "status--ok" : "status--drift"}`}>{deployment ? "Live on testnet" : "Built · deploy pending"}</span>
                  </td>
                  <td>Each read through its own interface. Chainlink has only BTC/USD on Stellar testnet today.</td>
                </tr>
                <tr>
                  <td>Attack replay</td>
                  <td>
                    <span className={`status ${replay ? "status--ok" : "status--drift"}`}>{replay ? "Recorded on testnet" : "Script ready"}</span>
                  </td>
                  <td>Uses demo feeds and demo tokens (DUSTRY, DUSDC) that have no value.</td>
                </tr>
                <tr>
                  <td>Be the liar</td>
                  <td>
                    <span className={`status ${deployment?.arena ? "status--ok" : "status--drift"}`}>
                      {deployment?.arena ? "Live on testnet" : "Built · deploy pending"}
                    </span>
                  </td>
                  <td>
                    Deploys a private guard, feeds and pools for each visitor. Its guard accepts a baseline every 5 seconds
                    instead of every 5 minutes, which makes it easier to attack than the live one.
                  </td>
                </tr>
                <tr>
                  <td>Mainnet</td>
                  <td><span className="status status--muted">Read only</span></td>
                  <td>Check a pool reads real mainnet pools and oracles. Parallax itself isn't deployed there.</td>
                </tr>
                <tr>
                  <td>TypeScript client and keeper</td>
                  <td><span className="status status--ok">Built</span></td>
                  <td>In the repo as workspace packages. Not on npm yet.</td>
                </tr>
                <tr>
                  <td>Stellar Registry listing</td>
                  <td><span className="status status--muted">Planned</span></td>
                  <td>Not published yet.</td>
                </tr>
                <tr>
                  <td>Security audit</td>
                  <td><span className="status status--bad">No third-party audit</span></td>
                  <td>Internal review in AUDIT.md in the repo. Don't use it with real funds.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section id="deployed">
          <h2>Deployed contracts</h2>
          {deployment ? (
            <>
              <dl className="settings panel">
                <div>
                  <dt>Parallax (live feeds)</dt>
                  <dd><ContractLink id={deployment.live.parallax} /></dd>
                </div>
                {replay && (
                  <>
                    <div>
                      <dt>Parallax (replay)</dt>
                      <dd><ContractLink id={replay.parallax} /></dd>
                    </div>
                    <div>
                      <dt>Pool A · single feed</dt>
                      <dd><ContractLink id={replay.naivePool} /></dd>
                    </div>
                    <div>
                      <dt>Pool B · Parallax</dt>
                      <dd><ContractLink id={replay.guardedPool} /></dd>
                    </div>
                    {replay.feeds.map((f) => (
                      <div key={f.label}>
                        <dt>Demo feed {f.label}</dt>
                        <dd><ContractLink id={f.contract} /></dd>
                      </div>
                    ))}
                  </>
                )}
              </dl>
              {replay && (
                <ul className="txs">
                  {replay.transactions.map((t) => (
                    <li key={t.step}>
                      <span className={t.ok ? "is-ok" : "is-bad"}>{t.ok ? "✓" : "✗"}</span>
                      <span>{t.step}</span>
                      <span className="small muted">{t.note}</span>
                      <TxLink hash={t.hash} />
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="note note--drift">
              Not deployed from this build yet. Running <code>./scripts/deploy-testnet.sh</code> writes{" "}
              <code>deployments/testnet.json</code>, and this section then lists every contract and transaction.
            </p>
          )}
          <p className="small muted">Oracles read on testnet, from each provider's documentation:</p>
          <dl className="settings panel">
            <div>
              <dt>Reflector (external prices)</dt>
              <dd><ContractLink id={TESTNET_ORACLES.reflector.cex} /></dd>
            </div>
            <div>
              <dt>RedStone adapter</dt>
              <dd><ContractLink id={TESTNET_ORACLES.redstone.adapter} /></dd>
            </div>
            <div>
              <dt>Chainlink proxy</dt>
              <dd><ContractLink id={TESTNET_ORACLES.chainlink.proxy} /></dd>
            </div>
          </dl>
        </section>

        <section id="faq">
          <h2>Questions</h2>
          <div className="faq">
            {FAQ.map(([question, answer], i) => {
              const isOpen = open === i;
              return (
                <div key={question} className={`faq__item${isOpen ? " is-open" : ""}`}>
                  <h3>
                    <button type="button" aria-expanded={isOpen} aria-controls={`faq-${i}`} onClick={() => setOpen(isOpen ? -1 : i)}>
                      <span>{question}</span>
                      <span className="faq__sign" aria-hidden="true">{isOpen ? "−" : "+"}</span>
                    </button>
                  </h3>
                  <div id={`faq-${i}`} className="faq__answer" role="region" hidden={!isOpen}>
                    <p>{answer}</p>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="small muted" style={{ marginTop: 24 }}>
            More in the <Ext to={REPO_URL}>repository README</Ext>.
          </p>
        </section>
      </article>
    </div>
  );
}
