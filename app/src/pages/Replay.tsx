import { useEffect, useState } from "react";

import { DEFAULT_CONFIG, ReadStatus, Verdict, evaluate, formatPrice, toScaled, tokenBalance } from "@parallax-oracle/client";

import { ContractLink, Ext, TxLink } from "../components/Ext";
import { PARALLAX_DECIMALS } from "../lib/feeds";
import { pct } from "../lib/format";
import { useInterval } from "../lib/hooks";
import { REPO_URL, deployment, explorer, network, short } from "../lib/network";
import { href } from "../lib/router";

/** The replay against Blend's own pool, recorded by scripts/blend-testnet.sh. */
interface BlendRecord {
  wasmHashes: { pool: string };
  parallax: string;
  naivePool: string;
  guardedPool: string;
  transactions: { step: string; hash: string; ok: boolean; note: string }[];
}
/** Shortens hashes in a recorded note and says plainly why a step has no transaction. */
function blendNote(t: { hash: string; note: string }): string {
  if (!t.hash && t.note.includes("trap")) return "No price, so Blend can't value the loan (no transaction)";
  return t.note.replace(/\b([0-9a-f]{12})[0-9a-f]{52}\b/g, "$1…");
}
const blend = ((deployment as unknown as { blend?: BlendRecord } | null)?.blend ?? null) as BlendRecord | null;

const POOL = 1_000_000;
const COLLATERAL = 12_500;
const REAL_PRICE = 1.06;
const PUMPED = 107;
const CF = 0.75;

interface Step {
  label: string;
  title: string;
  feeds: [number, number, number];
  naiveLiquidity: number;
  naiveMessage: string;
  guardMessage: string;
  narrative: string;
  /** Text that identifies this step's recorded transactions in deployments/testnet.json. */
  matches: string[];
}

const STEPS: Step[] = [
  {
    label: "Set up",
    title: "Two pools, same deposits",
    feeds: [REAL_PRICE, REAL_PRICE, REAL_PRICE],
    naiveLiquidity: POOL,
    naiveMessage: "Ready · oracle = thin_dex",
    guardMessage: "Ready · oracle = Parallax",
    narrative:
      "Three demo feeds price DUSTRY at its real $1.06, and Parallax stores that as its baseline. Lenders put 1,000,000 DUSDC in each pool. The attacker locks 12,500 DUSTRY (about $13,250) in both, which honestly lets them borrow about $9,937.",
    matches: ["All three feeds", "stores a $1.06 baseline", "Lenders put", "The attacker locks"],
  },
  {
    label: "Push price",
    title: "The thin market is pushed",
    feeds: [PUMPED, REAL_PRICE, REAL_PRICE],
    naiveLiquidity: POOL,
    naiveMessage: "thin_dex says DUSTRY = $107",
    guardMessage: "thin_dex is far from the other two",
    narrative:
      "The attacker buys DUSTRY in its only shallow market. thin_dex reads that market and now reports $107, about 100 times the real price. The two independent feeds still say $1.06.",
    matches: ["thin_dex reports"],
  },
  {
    label: "Borrow A",
    title: "Pool A pays out everything",
    feeds: [PUMPED, REAL_PRICE, REAL_PRICE],
    naiveLiquidity: 0,
    naiveMessage: "borrow 1,000,000 DUSDC · approved",
    guardMessage: "Not asked yet",
    narrative:
      "Pool A values the 12,500 DUSTRY at $1,337,500, so a 75% limit allows $1,003,125. The attacker borrows all 1,000,000 DUSDC in one transaction.",
    matches: ["Naive pool"],
  },
  {
    label: "Borrow B",
    title: "Pool B asks Parallax",
    feeds: [PUMPED, REAL_PRICE, REAL_PRICE],
    naiveLiquidity: 0,
    naiveMessage: "Drained",
    guardMessage: "borrow refused · priced at $1.06",
    narrative:
      "Parallax drops thin_dex as an outlier and answers $1.06 from the two feeds that agree, emitting an outlier event. At that price the same borrow is far over the $9,937 limit, so Pool B refuses it.",
    matches: ["Parallax drops", "Guarded pool: the same borrow"],
  },
  {
    label: "Worse case",
    title: "Two feeds pushed together",
    feeds: [PUMPED, PUMPED, REAL_PRICE],
    naiveLiquidity: 0,
    naiveMessage: "Drained",
    guardMessage: "No price · borrowing paused",
    narrative:
      "Suppose the attacker also moves feed_b to $107. Now two of three agree, so the median is $107. Parallax compares that with its $1.06 baseline, sees a jump far over 20%, and gives no price at all. Pool B pauses borrowing.",
    matches: ["Two of three", "Parallax refuses", "Guarded pool pauses"],
  },
  {
    label: "Result",
    title: "One pool drained, one untouched",
    feeds: [REAL_PRICE, REAL_PRICE, REAL_PRICE],
    naiveLiquidity: 0,
    naiveMessage: "Bad debt: 986,750 DUSDC",
    guardMessage: "Refused the attack · 0 lost",
    narrative:
      "The market falls back and every feed says $1.06 again. Pool A holds collateral worth about $13,250 against 1,000,000 DUSDC owed. Pool B lost nothing. Same deposits, one oracle setting apart.",
    matches: [],
  },
];

const T0 = 1_771_761_600; // 22 Feb 2026, the day of the attack
const BASELINE = { price: toScaled(REAL_PRICE.toFixed(2), PARALLAX_DECIMALS), timestamp: T0 - 600 };

function judge(feeds: [number, number, number]) {
  const raw = ["thin_dex", "feed_b", "feed_c"].map((label, i) => ({
    label,
    price: toScaled(feeds[i].toFixed(2), PARALLAX_DECIMALS),
    timestamp: T0 - 10,
  }));
  return evaluate(raw, DEFAULT_CONFIG, T0, BASELINE);
}

const fmt = (n: number) => n.toLocaleString("en-US");

interface PoolRead {
  naive: bigint;
  guarded: bigint;
  at: string;
}

export function Replay() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pools, setPools] = useState<{ busy: boolean; read?: PoolRead; error?: string }>({ busy: false });

  useInterval(
    () => {
      setStep((s) => {
        const next = Math.min(STEPS.length - 1, s + 1);
        if (next === STEPS.length - 1) setPlaying(false);
        return next;
      });
    },
    playing ? 2800 : null,
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select")) return;
      if (e.key === "ArrowRight") setStep((s) => Math.min(STEPS.length - 1, s + 1));
      if (e.key === "ArrowLeft") setStep((s) => Math.max(0, s - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const cur = STEPS[step];
  const report = judge(cur.feeds);
  const accepted = report.verdict === Verdict.Accepted;
  const naiveSeen = cur.feeds[0];
  const pushed = cur.feeds.some((f) => f > 2);
  const done = step === STEPS.length - 1;
  const debt = step >= 2 ? POOL : 0;
  const collateralSeen = COLLATERAL * naiveSeen;

  const replay = deployment?.replay ?? null;
  const txs = replay
    ? replay.transactions.filter((t) => cur.matches.some((m) => t.step.includes(m)))
    : [];

  async function readPools() {
    if (!replay) return;
    setPools({ busy: true });
    try {
      const [naive, guarded] = await Promise.all([
        tokenBalance(replay.debt.contract, replay.naivePool, network),
        tokenBalance(replay.debt.contract, replay.guardedPool, network),
      ]);
      setPools({ busy: false, read: { naive, guarded, at: new Date().toLocaleTimeString() } });
    } catch (e) {
      setPools({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  const terminal = replay
    ? [
        "$ ./scripts/deploy-testnet.sh",
        "",
        ...replay.transactions.map((t) => `${t.ok ? "✓" : "✗"} ${t.step}${t.hash ? `  ${short(t.hash, 4, 4)}` : ""}`),
      ].join("\n")
    : [
        "$ ./scripts/deploy-testnet.sh        # sample output",
        "",
        "✓ All three feeds report DUSTRY at $1.06",
        "✓ Parallax stores a $1.06 baseline for DUSTRY",
        "✓ Lenders put 1,000,000 DUSDC in each pool",
        "✓ The attacker locks 12,500 DUSTRY (about $13,250) in each pool",
        "✓ thin_dex reports DUSTRY at $107",
        "✓ Naive pool: attacker borrows all 1,000,000 DUSDC",
        "✓ Parallax drops thin_dex as an outlier and answers $1.06",
        "✗ Guarded pool: the same borrow is refused",
        "✓ Two of three feeds now say $107",
        "✓ Parallax refuses: a 100x jump from the $1.06 baseline",
        "✗ Guarded pool pauses borrowing",
      ].join("\n");

  return (
    <div className="wrap replay">
      <header className="page-head">
        <p className="eyebrow">Attack replay</p>
        <h1>The February pattern, rebuilt on testnet</h1>
        <p className="lead">
          Two identical demo pools and a demo token. One pool trusts a single feed, as the attacked pool did; the other
          trusts Parallax. Same deposits, same pushed price.
        </p>
        <div className="mode-banner">
          {replay ? (
            <span className="chip chip--accent">
              <span className="dot" aria-hidden="true" />
              Recorded on testnet · {new Date(deployment!.deployedAt).toUTCString()}
            </span>
          ) : (
            <span className="chip chip--drift">
              <span className="dot" aria-hidden="true" />
              Not run on testnet from this build yet · links appear after the deploy script runs
            </span>
          )}
          <span className="small muted">Demo tokens DUSTRY and DUSDC have no value.</span>
        </div>
      </header>

      <div className="player">
        <div className="player__controls">
          <button
            type="button"
            className="btn btn--primary btn--small"
            onClick={() => {
              if (playing) setPlaying(false);
              else {
                if (done) setStep(0);
                setPlaying(true);
              }
            }}
          >
            {playing ? "Pause" : done ? "Replay again" : "Play"}
          </button>
          <button type="button" className="btn btn--ghost btn--small" onClick={() => { setStep(0); setPlaying(false); }}>
            Restart
          </button>
          <span className="small muted player__where">
            Step {step + 1} of {STEPS.length} · {cur.title}
          </span>
          <span className="small muted mono player__keys">← → to step</span>
        </div>
        <ol className="player__steps">
          {STEPS.map((s, i) => (
            <li key={s.label}>
              <button
                type="button"
                className={i < step ? "is-past" : i === step ? "is-current" : ""}
                aria-current={i === step ? "step" : undefined}
                onClick={() => {
                  setStep(i);
                  setPlaying(false);
                }}
              >
                <span className="mono">{i + 1}</span> {s.label}
              </button>
            </li>
          ))}
        </ol>
        <input
          className="player__scrub"
          type="range"
          min={0}
          max={STEPS.length - 1}
          value={step}
          aria-label="Replay step"
          onChange={(e) => {
            setStep(Number(e.target.value));
            setPlaying(false);
          }}
        />
      </div>

      <div className="stage">
        <section className={`panel pool${debt ? " pool--bad" : ""}${step === 2 ? " shake" : ""}`} key={`a-${step}`}>
          <div className="panel__head">
            <h2>Pool A · single feed</h2>
            <span className="small muted">Trusts thin_dex only</span>
          </div>
          <div className="panel__body">
            <div className="small muted">DUSDC left to lend</div>
            <div className="pool__value" style={{ color: cur.naiveLiquidity < POOL ? "var(--refused)" : undefined }}>
              {fmt(cur.naiveLiquidity)}
            </div>
            <div className={`bar${cur.naiveLiquidity < POOL ? " bar--bad" : ""}`}>
              <span style={{ width: `${(cur.naiveLiquidity / POOL) * 100}%` }} />
            </div>
            <dl className="pool__facts">
              <div>
                <dt>Price it sees</dt>
                <dd style={{ color: naiveSeen > 2 ? "var(--refused)" : undefined }}>${naiveSeen.toFixed(2)}</dd>
              </div>
              <div>
                <dt>Collateral as it values it</dt>
                <dd>${fmt(Math.round(collateralSeen))}</dd>
              </div>
              <div>
                <dt>Owed to the pool</dt>
                <dd>{fmt(debt)} DUSDC</dd>
              </div>
            </dl>
            <p className={`pool__msg${step >= 1 ? " is-bad" : ""}`}>{cur.naiveMessage}</p>
          </div>
        </section>

        <section className="panel feeds">
          <div className="panel__head">
            <h2>Demo token DUSTRY / USD</h2>
          </div>
          <div className="panel__body">
            <ul className="feeds__list">
              {report.readings.map((r, i) => (
                <li key={r.label} className={cur.feeds[i] > 2 ? "is-bad" : ""}>
                  <span>
                    <span className="mono">{r.label}</span>
                    <span className="small muted">{i === 0 ? "Reads the thin market" : "Independent demo feed"}</span>
                  </span>
                  <span className="mono feeds__price">${cur.feeds[i].toFixed(2)}</span>
                </li>
              ))}
            </ul>
            <div className={`verdict${accepted ? (pushed ? " verdict--drop" : "") : " verdict--bad"}`}>
              <div className="small muted">Parallax verdict</div>
              <div className="verdict__value">
                {accepted ? `$${formatPrice(report.price, PARALLAX_DECIMALS, 2)}` : "No price"}
              </div>
              <div className="small">
                {report.verdict === Verdict.BaselineJump
                  ? `The median of $${formatPrice(toScaled(PUMPED, PARALLAX_DECIMALS), PARALLAX_DECIMALS, 2)} is over ${pct(DEFAULT_CONFIG.maxJumpBps)} from the $1.06 baseline.`
                  : report.outliers
                    ? `thin_dex is ${pct(report.readings.find((x) => x.status === ReadStatus.Outlier)?.deviationBps ?? 0, 0)} from the median, over the ${pct(DEFAULT_CONFIG.maxSpreadBps)} limit, so it is dropped.`
                    : `All three feeds within ${pct(DEFAULT_CONFIG.maxSpreadBps)} of the median.`}
              </div>
            </div>
            <p className="small muted">Judged here by the contract's own rules: 10-minute staleness, 2% spread, 20% baseline jump.</p>
          </div>
        </section>

        <section className={`panel pool pool--guard${step === 3 || step === 4 ? " shake" : ""}`} key={`b-${step}`}>
          <div className="panel__head">
            <h2>Pool B · Parallax</h2>
            <span className="small muted">Trusts the guard</span>
          </div>
          <div className="panel__body">
            <div className="small muted">DUSDC left to lend</div>
            <div className="pool__value" style={{ color: "var(--accent)" }}>
              {fmt(POOL)}
            </div>
            <div className="bar bar--accent">
              <span style={{ width: "100%" }} />
            </div>
            <dl className="pool__facts">
              <div>
                <dt>Price it sees</dt>
                <dd style={{ color: accepted ? undefined : "var(--drift)" }}>
                  {accepted ? `$${formatPrice(report.price, PARALLAX_DECIMALS, 2)}` : "No price"}
                </dd>
              </div>
              <div>
                <dt>Most it would lend</dt>
                <dd>{accepted ? `$${fmt(Math.floor(COLLATERAL * REAL_PRICE * CF))}` : "0 · paused"}</dd>
              </div>
              <div>
                <dt>Owed to the pool</dt>
                <dd>0 DUSDC</dd>
              </div>
            </dl>
            <p className={`pool__msg${pushed ? " is-drift" : " is-ok"}`}>{cur.guardMessage}</p>
          </div>
        </section>
      </div>

      <div className={`result${done ? " is-done" : ""}`}>
        <div>
          <p className="eyebrow eyebrow--muted">Result</p>
          <h2>Same deposits. One oracle setting apart.</h2>
        </div>
        <div className="result__numbers">
          <div>
            <span className="result__big is-bad">−100%</span>
            <span className="small muted">Pool A liquidity</span>
          </div>
          <div>
            <span className="result__big is-ok">0%</span>
            <span className="small muted">Pool B lost</span>
          </div>
        </div>
      </div>

      <div className="replay__bottom">
        <section className="panel" aria-labelledby="narrative-title">
          <div className="panel__head">
            <h2 id="narrative-title">What happened at this step</h2>
            <span className="small muted">{replay ? "Every link opens the testnet transaction" : "Links appear once the replay runs on testnet"}</span>
          </div>
          <div className="panel__body">
            <p className="narrative">{cur.narrative}</p>
            {replay && txs.length > 0 && (
              <ul className="txs">
                {txs.map((t) => (
                  <li key={t.step}>
                    <span className={t.ok ? "is-ok" : "is-bad"}>{t.ok ? "✓" : "✗"}</span>
                    <span>{t.step}</span>
                    <span className="small muted">{t.note}</span>
                    <TxLink hash={t.hash} />
                  </li>
                ))}
              </ul>
            )}
            {replay && step === STEPS.length - 1 && (
              <div className="pools-now">
                <button type="button" className="btn btn--ghost btn--small" onClick={readPools} disabled={pools.busy}>
                  {pools.busy ? <><span className="spinner" /> Reading…</> : "Read both pools on testnet now"}
                </button>
                {pools.read && (
                  <p className="small">
                    At {pools.read.at}: Pool A holds {formatPrice(pools.read.naive, 7, 2)} DUSDC, Pool B holds{" "}
                    {formatPrice(pools.read.guarded, 7, 2)} DUSDC.
                  </p>
                )}
                {pools.error && <p className="small" style={{ color: "var(--refused)" }}>{pools.error}</p>}
                <p className="small muted">
                  Pool A <ContractLink id={replay.naivePool} /> · Pool B <ContractLink id={replay.guardedPool} /> · Guard{" "}
                  <ContractLink id={replay.parallax} /> · Attacker{" "}
                  <Ext to={explorer.account(replay.attacker)} className="mono">{short(replay.attacker)}</Ext>
                </p>
              </div>
            )}
          </div>
        </section>

        <section className="panel" aria-labelledby="run-title">
          <div className="panel__head">
            <h2 id="run-title">Run it yourself</h2>
          </div>
          <div className="panel__body">
            <p className="muted-2">
              One command builds the contracts, deploys the guard, the three demo feeds, both demo tokens and both pools to
              testnet from a fresh throwaway key, runs every step and writes each transaction hash to{" "}
              <code>deployments/testnet.json</code>.
            </p>
            <ul className="ticks small">
              <li>Needs the Stellar CLI, Rust with the wasm32v1-none target, and jq</li>
              <li>Funds a fresh test account from Friendbot</li>
              <li>Takes a few minutes on testnet</li>
            </ul>
            <div className="code terminal">
              <div className="code__bar">
                <span>terminal{replay ? " · this build's run" : " · sample output"}</span>
              </div>
              <pre>
                <code>{terminal}</code>
              </pre>
            </div>
            <p className="small muted" style={{ marginTop: 14 }}>
              The same steps run as a Rust test with no network: <code>cargo test replay</code>.{" "}
              <a className="link" href={REPO_URL} target="_blank" rel="noreferrer">Source code</a> ·{" "}
              <a className="link" href={href("docs", "status")}>What's real and what's demo</a>
            </p>
          </div>
        </section>
      </div>

      {blend && (
        <section className="panel replay__blend" aria-labelledby="blend-title">
          <div className="panel__head">
            <h2 id="blend-title">The same attack on Blend's own pool</h2>
            <span className="small muted">Blend's published pool contracts, on testnet</span>
          </div>
          <div className="panel__body">
            <p className="muted-2">
              Two pools built from the pool code Blend deployed on testnet (wasm{" "}
              <span className="mono">{blend.wasmHashes.pool.slice(0, 12)}…</span>), with demo tokens that have no value.
              One reads the pushed feed alone, the other reads Parallax.
            </p>
            <ul className="txs txs--cols">
              {blend.transactions.map((t) => (
                <li key={t.step}>
                  <span className={t.hash ? "is-ok" : "is-bad"}>{t.hash ? "✓" : "✗"}</span>
                  <span>{t.step}</span>
                  <span className="small muted">{blendNote(t)}</span>
                  <TxLink hash={t.hash} />
                </li>
              ))}
            </ul>
            <p className="small muted">
              Pool on one feed <ContractLink id={blend.naivePool} /> · Pool on Parallax <ContractLink id={blend.guardedPool} /> ·
              Guard <ContractLink id={blend.parallax} />
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
