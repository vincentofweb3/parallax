import { useState } from "react";

import { StrKey } from "@stellar/stellar-sdk";
import {
  ContractClient,
  DEFAULT_CONFIG,
  ReadStatus,
  TESTNET_ORACLES,
  Verdict,
  VERDICT_TEXT,
  deviationBps,
  evaluate,
  formatPrice,
  otherAsset,
  stellarAsset,
  toScaled,
} from "@parallax-oracle/client";

import { CodeBlock } from "../components/CodeBlock";
import { ContractLink } from "../components/Ext";
import { PARALLAX_DECIMALS, sourceName } from "../lib/feeds";
import { pct } from "../lib/format";
import { REPO_URL, deployment, liveParallax, network, short } from "../lib/network";
import { href } from "../lib/router";

const BLEND_SAMPLE_POOL = "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF";
const PARALLAX_ID = deployment?.live.parallax ?? "<PARALLAX_CONTRACT_ID>";

interface Tab {
  title: string;
  sub: string;
  file: string;
  code: string;
  steps: [string, string][];
  caveat: string;
}

const TABS: Tab[] = [
  {
    title: "Blend pool creator",
    sub: "Point a new pool at Parallax",
    file: "deploy a pool with the Blend v2 pool factory",
    code: `stellar contract invoke --network testnet --source $ADMIN \\
  --id $POOL_FACTORY -- deploy \\
  --admin $ADMIN \\
  --name "My XLM pool" \\
  --salt $(openssl rand -hex 32) \\
  --oracle ${PARALLAX_ID} \\
  --backstop_take_rate 1000000 \\
  --max_positions 4 \\
  --min_collateral 0`,
    steps: [
      ["Check coverage", "Each reserve must be guarded by its token address with at least two sources. See the table below."],
      ["Use the Parallax contract ID as the oracle", "One ID for every asset. Blend calls lastprice(Asset::Stellar(token)) and decimals(), both of which Parallax answers."],
      ["Deploy as usual", "Reserves, backstop and emissions are set up exactly as for any Blend pool."],
    ],
    caveat:
      "Blend fixes a pool's oracle when the pool is deployed, so this is for new pools. Moving an existing pool means deploying a new one and moving liquidity.",
  },
  {
    title: "Soroban developer",
    sub: "Call the guard from Rust",
    file: "src/lib.rs",
    code: `use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol};

// Parallax speaks SEP-40, so these few lines are the whole interface.
#[contracttype]
pub enum Asset { Stellar(Address), Other(Symbol) }

#[contracttype]
pub struct PriceData { pub price: i128, pub timestamp: u64 }

#[contractclient(name = "OracleClient")]
pub trait Oracle {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

pub fn price_of(env: &Env, guard: &Address, token: &Address) -> Result<i128, Error> {
    match OracleClient::new(env, guard).lastprice(&Asset::Stellar(token.clone())) {
        Some(p) if p.price > 0 => Ok(p.price), // median, 7 decimals
        _ => Err(Error::PriceUnavailable),       // pause, never fall back
    }
}`,
    steps: [
      ["Declare the SEP-40 client", "Any contract that already reads a SEP-40 oracle can read Parallax with no change."],
      ["Read a price", "lastprice returns Some(price) or None. Prices use decimals(), which is 7."],
      ["Treat None as stop", "Pause the action that needed a price. Never fall back to a single source."],
    ],
    caveat: "contracts/mini-lend in the repo is a complete pool built this way, with tests that replay the attack.",
  },
  {
    title: "dapp developer",
    sub: "Show prices and refusals in a UI",
    file: "src/price.ts",
    code: `import { ParallaxClient, TESTNET, Verdict, VERDICT_TEXT, otherAsset, formatPrice }
  from "@parallax-oracle/client";

const px = new ParallaxClient("${PARALLAX_ID}", TESTNET);
const btc = otherAsset("BTC");

const price = await px.lastprice(btc);       // free: a simulated read
if (price) {
  show(formatPrice(price.price, await px.decimals()));
} else {
  const report = await px.check(btc);         // every source, and why
  showPaused(VERDICT_TEXT[report.verdict]);   // e.g. "Refused: the sources disagree"
}`,
    steps: [
      ["Add the client", "It lives in packages/parallax-js in the repo: npm install, then import @parallax-oracle/client."],
      ["Read with simulated calls", "Reads cost nothing and sign nothing. No wallet needed."],
      ["Explain refusals", "check() returns each source's price, age and status, so the UI can say exactly why."],
    ],
    caveat: "The client is not published to npm yet. Until it is, use it from the repo as a workspace package.",
  },
  {
    title: "AI agent",
    sub: "Let a coding agent wire it up",
    file: "prompt",
    code: `Read AGENTS.md and SKILL.md in ${REPO_URL}.
Use Parallax ${PARALLAX_ID} on Stellar testnet as the SEP-40 oracle
for my lending contract. Treat a missing price as "pause", and add a test
that pushes one feed 100x and checks that the borrow is refused.`,
    steps: [
      ["Point the agent at the repo", "AGENTS.md gives the build, test and deploy commands; SKILL.md gives the integration steps."],
      ["Ask for the safe pattern", "Missing price means pause. The agent should never add a single-oracle fallback."],
      ["Keep the attack test", "The replay tests in contracts/parallax show how to write one."],
    ],
    caveat: "Review what an agent writes before deploying it anywhere, as you would any code.",
  },
];

type TryResult = { tone: "ok" | "drift" | "bad"; text: string; note: string };

interface PoolCheck {
  id: string;
  oracle: string;
  status: number;
  maxPositions: number;
  reserves: { address: string; symbol: string; guarded: number | null }[];
  usesParallax: boolean;
}

const POOL_STATUS: Record<number, string> = {
  0: "Admin active",
  1: "Active",
  2: "Admin on ice",
  3: "On ice",
  4: "Admin frozen",
  5: "Frozen",
  6: "Setup",
};

/** The coverage the deploy script sets up, used until a deployment exists. */
const PLANNED_COVERAGE = [
  { symbol: "BTC", address: null as string | null, sources: ["reflector", "redstone", "chainlink"] },
  { symbol: "ETH", address: null, sources: ["reflector", "redstone"] },
  { symbol: "XLM", address: null, sources: ["reflector", "redstone"] },
  { symbol: "XLM", address: "native token", sources: ["reflector", "redstone"] },
];

export function Integrate() {
  const [tab, setTab] = useState(0);
  const [tryState, setTryState] = useState<{ busy: boolean; result?: TryResult }>({ busy: false });
  const [poolId, setPoolId] = useState("");
  const [pool, setPool] = useState<{ busy: boolean; result?: PoolCheck; error?: string }>({ busy: false });

  const cur = TABS[tab];
  const coverage = deployment
    ? deployment.live.assets.map((a) => ({ symbol: a.symbol, address: a.address ?? null, sources: a.sources }))
    : PLANNED_COVERAGE;

  async function tryLive() {
    setTryState({ busy: true });
    if (!liveParallax) {
      // Demo: judge three mock BTC readings with the contract's rules.
      const now = Math.floor(Date.now() / 1000);
      const raw = [94_212.4, 94_205.1, 94_219.8].map((v, i) => ({
        label: ["reflector", "redstone", "chainlink"][i],
        price: toScaled(v, PARALLAX_DECIMALS),
        timestamp: now - 30 * (i + 1),
      }));
      const r = evaluate(raw, DEFAULT_CONFIG, now);
      window.setTimeout(
        () =>
          setTryState({
            busy: false,
            result: {
              tone: "ok",
              text: `Some(PriceData {\n  price: ${r.price.toString().replace(/\B(?=(\d{3})+(?!\d))/g, "_")},  // $${formatPrice(r.price, 7, 2)}\n  timestamp: ${r.timestamp},\n})`,
              note: "Demo: mock readings judged by the contract's rules, because nothing is deployed from this build.",
            },
          }),
        500,
      );
      return;
    }
    try {
      const asset = otherAsset("BTC");
      const [price, report] = await Promise.all([liveParallax.lastprice(asset), liveParallax.check(asset)]);
      const lines = report.readings
        .map((x) => `  ${x.label.padEnd(10)} ${x.status === ReadStatus.Unavailable ? "no answer" : "$" + formatPrice(x.price, 7, 2)}  ${["agrees", "stale", "unavailable", "invalid", "outlier"][x.status]}`)
        .join("\n");
      setTryState({
        busy: false,
        result: price
          ? {
              tone: "ok",
              text: `lastprice(Other("BTC"))\n→ Some { price: ${price.price}, timestamp: ${price.timestamp} }   // $${formatPrice(price.price, 7, 2)}\n\ncheck(Other("BTC")) readings:\n${lines}`,
              note: "Live read from testnet. It signs nothing and costs nothing.",
            }
          : {
              tone: "drift",
              text: `lastprice(Other("BTC"))\n→ None   // ${VERDICT_TEXT[report.verdict]}\n\ncheck(Other("BTC")) readings:\n${lines}`,
              note: "Live read from testnet. A pool reading this would pause BTC borrows.",
            },
      });
    } catch (e) {
      setTryState({ busy: false, result: { tone: "bad", text: e instanceof Error ? e.message : String(e), note: "The read failed." } });
    }
  }

  function tryAttack() {
    const now = Math.floor(Date.now() / 1000);
    const raw = [
      { label: "thin_dex", price: toScaled(107, PARALLAX_DECIMALS), timestamp: now - 5 },
      { label: "feed_b", price: toScaled(107, PARALLAX_DECIMALS), timestamp: now - 20 },
      { label: "feed_c", price: toScaled("1.06", PARALLAX_DECIMALS), timestamp: now - 40 },
    ];
    const r = evaluate(raw, DEFAULT_CONFIG, now, { price: toScaled("1.06", PARALLAX_DECIMALS), timestamp: now - 900 });
    setTryState({
      busy: false,
      result: {
        tone: "drift",
        text: `lastprice(DUSTRY)   // two of three feeds pushed to $107\n→ None\n\nevent refused { asset: Stellar(DUSTRY), verdict: ${Verdict[r.verdict]}, fresh: 3 }\n// median $107 is ${pct(deviationBps(toScaled(107, PARALLAX_DECIMALS), toScaled("1.06", PARALLAX_DECIMALS)), 0)} from the $1.06 baseline; limit ${pct(DEFAULT_CONFIG.maxJumpBps)}`,
        note: "Simulated with the contract's rules. The same case runs on testnet in the attack replay.",
      },
    });
  }

  async function checkPool(id: string) {
    const trimmed = id.trim();
    setPoolId(trimmed);
    if (!StrKey.isValidContract(trimmed)) {
      setPool({ busy: false, error: "That isn't a contract ID. It should start with C and be 56 characters long." });
      return;
    }
    setPool({ busy: true });
    try {
      const c = new ContractClient(trimmed, network);
      const [config, reserveList] = await Promise.all([c.read("get_config"), c.read("get_reserve_list")]);
      const cfg = config as { oracle: string; status: number; max_positions: number };
      const reserves = await Promise.all(
        (reserveList as string[]).map(async (address) => {
          let symbol = short(address);
          try {
            symbol = String(await new ContractClient(address, network).read("symbol"));
          } catch {
            // Not every token answers symbol(); fall back to its address.
          }
          let guarded: number | null = null;
          if (liveParallax) {
            try {
              guarded = (await liveParallax.sources(stellarAsset(address))).length;
            } catch {
              guarded = null;
            }
          }
          return { address, symbol: symbol === "native" ? "XLM" : symbol, guarded };
        }),
      );
      setPool({
        busy: false,
        result: {
          id: trimmed,
          oracle: String(cfg.oracle),
          status: Number(cfg.status),
          maxPositions: Number(cfg.max_positions),
          reserves,
          usesParallax: Boolean(liveParallax && String(cfg.oracle) === liveParallax.contractId),
        },
      });
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      setPool({
        busy: false,
        error: /get_config|non-existent|MissingValue|not found/i.test(text)
          ? "That contract doesn't answer like a Blend v2 pool on testnet."
          : `The pool couldn't be read: ${text}`,
      });
    }
  }

  const covered = pool.result?.reserves.filter((r) => r.guarded && r.guarded >= DEFAULT_CONFIG.minQuorum).length ?? 0;

  return (
    <div className="wrap integrate">
      <header className="page-head">
        <p className="eyebrow">Integrate</p>
        <h1>Integrate Parallax</h1>
        <p className="lead">
          Parallax answers the same SEP-40 calls as any Stellar price oracle. Pick how you build, then copy what you need.
        </p>
        <div className="mode-banner">
          {liveParallax ? (
            <span className="small muted">
              Testnet contract <ContractLink id={liveParallax.contractId} />
            </span>
          ) : (
            <span className="chip chip--drift">
              <span className="dot" aria-hidden="true" />
              The contract ID fills in here once the deploy script has run
            </span>
          )}
        </div>
      </header>

      <div className="int-tabs" role="tablist" aria-label="How you build">
        {TABS.map((t, i) => (
          <button
            key={t.title}
            type="button"
            role="tab"
            aria-selected={tab === i}
            className={`int-tab${tab === i ? " is-selected" : ""}`}
            onClick={() => setTab(i)}
          >
            <strong>{t.title}</strong>
            <span>{t.sub}</span>
          </button>
        ))}
      </div>

      <div className="int-body" role="tabpanel">
        <div className="int-steps">
          <ol>
            {cur.steps.map(([title, body], i) => (
              <li key={title}>
                <span className="int-steps__n">{i + 1}</span>
                <div>
                  <strong>{title}</strong>
                  <p>{body}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="note">{cur.caveat}</p>
        </div>
        <CodeBlock file={cur.file} code={cur.code} />
      </div>

      <section className="panel try" aria-labelledby="try-title">
        <div className="panel__head">
          <h2 id="try-title">Try it</h2>
          <span className="small muted">{liveParallax ? "A live read and a simulation" : "Demo until deployed"}</span>
        </div>
        <div className="panel__body try__body">
          <div className="try__buttons">
            <button type="button" className="btn btn--ghost btn--small" onClick={tryLive} disabled={tryState.busy}>
              lastprice(BTC)
            </button>
            <button type="button" className="btn btn--ghost btn--small" onClick={tryAttack} disabled={tryState.busy}>
              lastprice during the attack
            </button>
          </div>
          <div className={`try__out try__out--${tryState.result?.tone ?? "idle"}`} aria-live="polite">
            {tryState.busy ? (
              <span>
                <span className="spinner" /> Simulating the call…
              </span>
            ) : tryState.result ? (
              <>
                <pre>{tryState.result.text}</pre>
                <p className="small muted">{tryState.result.note}</p>
              </>
            ) : (
              <span className="muted">Pick a call to see what a pool would get back.</span>
            )}
          </div>
        </div>
      </section>

      <section className="panel pool-check" aria-labelledby="pool-title">
        <div className="panel__head">
          <h2 id="pool-title">Check a pool</h2>
          <span className="small muted">Free read · no wallet</span>
        </div>
        <div className="panel__body">
          <p className="muted-2">
            Paste a Blend v2 pool's contract ID on testnet to see which oracle it trusts and whether Parallax covers its
            reserves.
          </p>
          <form
            className="pool-check__form"
            onSubmit={(e) => {
              e.preventDefault();
              void checkPool(poolId);
            }}
          >
            <label className="field">
              Pool contract ID
              <input
                className="input"
                value={poolId}
                onChange={(e) => setPoolId(e.target.value)}
                placeholder="C…"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={Boolean(pool.error)}
              />
            </label>
            <div className="pool-check__actions">
              <button type="submit" className="btn btn--primary btn--small" disabled={pool.busy || !poolId.trim()}>
                {pool.busy ? <><span className="spinner" /> Reading the pool…</> : "Check pool"}
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--small"
                onClick={() => {
                  setPoolId(BLEND_SAMPLE_POOL);
                  void checkPool(BLEND_SAMPLE_POOL);
                }}
              >
                Use Blend's testnet pool
              </button>
            </div>
          </form>
          {pool.error && <p className="note note--refused" role="alert">{pool.error}</p>}
          {pool.result && (
            <div className={`pool-check__result${pool.result.usesParallax ? " is-ok" : " is-drift"}`}>
              <div className="pool-check__title">
                <strong className="mono">{short(pool.result.id, 6, 4)}</strong>
                <span className={`status ${pool.result.usesParallax ? "status--ok" : "status--drift"}`}>
                  {pool.result.usesParallax ? "Guarded by Parallax" : "Not on Parallax"}
                </span>
              </div>
              <dl className="settings">
                <div>
                  <dt>Oracle now</dt>
                  <dd>
                    <ContractLink id={pool.result.oracle} />
                    {pool.result.oracle === TESTNET_ORACLES.reflector.dex ? " (Reflector DEX)" : ""}
                  </dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>{POOL_STATUS[pool.result.status] ?? pool.result.status}</dd>
                </div>
                <div>
                  <dt>Reserves</dt>
                  <dd>{pool.result.reserves.map((r) => r.symbol).join(", ") || "None"}</dd>
                </div>
                <div>
                  <dt>Parallax covers</dt>
                  <dd>
                    {liveParallax
                      ? `${covered} of ${pool.result.reserves.length} reserves`
                      : "Known once Parallax is deployed"}
                  </dd>
                </div>
              </dl>
              {liveParallax && (
                <ul className="pool-check__reserves">
                  {pool.result.reserves.map((r) => (
                    <li key={r.address}>
                      <span className="mono">{r.symbol}</span>
                      <span className="small muted mono">{short(r.address)}</span>
                      <span className={`status ${r.guarded ? "status--ok" : "status--muted"}`}>
                        {r.guarded ? `${r.guarded} sources` : "Not guarded yet"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="small muted-2">
                {pool.result.usesParallax
                  ? "Every price this pool uses comes from the median of independent sources."
                  : "This pool's oracle isn't Parallax. A new pool with the same settings and Parallax as its oracle would read every configured source for each covered reserve."}
              </p>
            </div>
          )}
        </div>
      </section>

      <section className="panel coverage" aria-labelledby="coverage-title">
        <div className="panel__head">
          <h2 id="coverage-title">Which sources cover which assets</h2>
          <span className="small muted">{deployment ? "As deployed on testnet" : "As the deploy script sets it up"}</span>
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Asset</th>
                <th scope="col">Keyed by</th>
                <th scope="col">Reflector</th>
                <th scope="col">RedStone</th>
                <th scope="col">Chainlink</th>
                <th scope="col">Guard mode</th>
              </tr>
            </thead>
            <tbody>
              {coverage.map((c) => (
                <tr key={`${c.symbol}-${c.address}`}>
                  <td className="mono">{c.symbol}</td>
                  <td className="small">{c.address ? (c.address.startsWith("C") ? <ContractLink id={c.address} /> : "token address") : "ticker"}</td>
                  {["reflector", "redstone", "chainlink"].map((s) => (
                    <td key={s}>
                      {c.sources.includes(s) ? (
                        <span className="status status--ok">✓ {sourceName(s)}</span>
                      ) : (
                        <span className="status status--muted">No testnet feed</span>
                      )}
                    </td>
                  ))}
                  <td className="small">
                    Median of {c.sources.length}
                    {c.sources.length === 2 ? ", both must agree" : ", one may be dropped"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="panel__body small muted">
          Chainlink publishes only BTC/USD on Stellar testnet today. Blend pools ask by token address, so only rows keyed
          by a token address can serve a pool. <a className="link" href={href("docs", "checks")}>How each mode decides</a>
        </p>
      </section>
    </div>
  );
}
