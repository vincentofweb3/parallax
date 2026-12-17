import { useEffect, useMemo, useRef, useState } from "react";

import {
  ContractCallError,
  OutlierPolicy,
  type RawReading,
  ReadStatus,
  type SimReport,
  Verdict,
  deviationBps,
  evaluate,
  unanimous,
} from "@parallax-oracle/client";

import { ContractLink, TxLink } from "../components/Ext";
import { Orbit, type OrbitBody } from "../components/Orbit";
import { type AssetView, type EventRow, PARALLAX_DECIMALS, sourceName, useEvents, useFeeds } from "../lib/feeds";
import { age, duration, pct, usd } from "../lib/format";
import { useNow } from "../lib/hooks";
import { deployment, liveParallax, short } from "../lib/network";
import { href } from "../lib/router";
import { connectVarial } from "../lib/wallet";

const PUSH_BPS = 600; // "Push one source 6% off"

const STATUS_VIEW: Record<ReadStatus, { text: string; tone: string }> = {
  [ReadStatus.Agrees]: { text: "Agrees", tone: "ok" },
  [ReadStatus.Stale]: { text: "Stale", tone: "muted" },
  [ReadStatus.Unavailable]: { text: "No answer", tone: "bad" },
  [ReadStatus.Invalid]: { text: "Invalid", tone: "bad" },
  [ReadStatus.Outlier]: { text: "Outlier", tone: "drift" },
};

const REFUSAL_TEXT: Record<Verdict, string> = {
  [Verdict.Accepted]: "",
  [Verdict.UnknownAsset]: "Asset not configured",
  [Verdict.NoQuorum]: "Too few fresh sources",
  [Verdict.Disagreement]: "Sources disagree",
  [Verdict.BaselineJump]: "Jumped too far from baseline",
  [Verdict.NoBaseline]: "Sources disagree and no baseline is stored",
};

interface Sim {
  push: boolean;
  stale: boolean;
}

/** Apply the in-page "what if" changes to raw readings. */
function simulate(raw: RawReading[], sim: Sim, now: number, maxAge: number): RawReading[] {
  return raw.map((r, i) => {
    let next = { ...r };
    // Push the second source (RedStone in the live set), or the only one left.
    if (sim.push && i === Math.min(1, raw.length - 1) && next.price !== null) {
      next = { ...next, price: next.price + (next.price * BigInt(PUSH_BPS)) / 10_000n, timestamp: now };
    }
    // Make the last source miss its heartbeat.
    if (sim.stale && i === raw.length - 1) {
      next = { ...next, timestamp: now - (next.maxAge || maxAge) - 1_200 };
    }
    return next;
  });
}

function freshCount(report: SimReport): number {
  return report.readings.filter((r) => r.status === ReadStatus.Agrees || r.status === ReadStatus.Outlier).length;
}

interface CheckRow {
  name: string;
  pass: boolean | null;
  detail: string;
}

function checksFor(report: SimReport, view: AssetView, config: { maxAge: number; maxSpreadBps: number; minQuorum: number; maxJumpBps: number; baselineMaxAge: number }, now: number): CheckRow[] {
  const fresh = freshCount(report);
  const stale = report.readings.filter((r) => r.status === ReadStatus.Stale).length;
  const broken = report.readings.filter((r) => r.status === ReadStatus.Unavailable || r.status === ReadStatus.Invalid).length;
  const quorumOk = fresh >= config.minQuorum;
  const spreadReached = quorumOk;
  const spreadOk = report.verdict !== Verdict.Disagreement;
  const maxDev = Math.max(0, ...report.readings.filter((r) => r.status === ReadStatus.Agrees || r.status === ReadStatus.Outlier).map((r) => r.deviationBps));
  // An old baseline still binds while any source dissents or is missing.
  const contested = !unanimous(report);
  const baselineBinds = view.baseline && (contested || now - view.baseline.timestamp <= config.baselineMaxAge);
  const baselineReached = spreadReached && spreadOk;
  let baselineDetail = "Off for this guard";
  if (config.maxJumpBps > 0) {
    if (!baselineReached) baselineDetail = "Not reached";
    else if (!view.baseline) baselineDetail = contested ? "No baseline stored · every source must agree" : "No baseline stored yet · every source agrees";
    else if (!baselineBinds) baselineDetail = `Baseline older than ${duration(config.baselineMaxAge)} · every source agrees on the new price`;
    else {
      const candidate = report.verdict === Verdict.Accepted ? report.price : null;
      baselineDetail =
        candidate !== null
          ? `${pct(deviationBps(candidate, view.baseline.price), 2)} from baseline · limit ${pct(config.maxJumpBps)}`
          : `Over ${pct(config.maxJumpBps)} from baseline ${usd(view.baseline.price)}`;
    }
  }
  const custom = view.raw.some((r) => (r.maxAge ?? 0) > 0);
  const limits = custom ? `limit ${duration(config.maxAge)}, or each feed's heartbeat` : `limit ${duration(config.maxAge)}`;
  return [
    {
      name: "Quorum",
      pass: quorumOk,
      detail: `${fresh} of ${report.readings.length} fresh · need ${config.minQuorum}`,
    },
    {
      name: "Staleness",
      pass: true,
      detail:
        stale + broken === 0
          ? `All fresh · ${limits}`
          : `${stale + broken} source${stale + broken === 1 ? "" : "s"} left out · ${limits}`,
    },
    {
      name: "Spread",
      pass: spreadReached ? spreadOk : null,
      detail: spreadReached
        ? `max ${pct(maxDev, 2)} from median · limit ${pct(config.maxSpreadBps)}${report.outliers && spreadOk ? ` · ${report.outliers} dropped` : ""}`
        : "Not reached",
    },
    {
      name: "Baseline",
      pass:
        report.verdict === Verdict.BaselineJump || report.verdict === Verdict.NoBaseline
          ? false
          : baselineReached && baselineBinds
            ? true
            : null,
      detail: baselineDetail,
    },
  ];
}

function Chart({ points }: { points: (number | null)[] }) {
  const n = 60;
  const w = 600 / (n - 1);
  const values = points.filter((p): p is number => p !== null);
  const lo0 = values.length ? Math.min(...values) : 0;
  const hi0 = values.length ? Math.max(...values) : 1;
  const pad = Math.max((hi0 - lo0) * 0.25, Math.abs(hi0) * 0.0005, 1e-9);
  const lo = lo0 - pad;
  const hi = hi0 + pad;
  const offset = n - points.length;
  let line = "";
  let refused = "";
  let pen = false;
  points.forEach((p, i) => {
    const x = ((offset + i) * w).toFixed(1);
    if (p === null) {
      refused += `M${x} 0 V180 `;
      pen = false;
      return;
    }
    const y = (180 - ((p - lo) / (hi - lo)) * 180).toFixed(1);
    line += `${pen ? "L" : "M"}${x} ${y} `;
    pen = true;
  });
  return (
    <svg viewBox="0 0 600 180" preserveAspectRatio="none" className="chart" role="img" aria-label="Parallax price over the last reads">
      {[45, 90, 135].map((y) => (
        <line key={y} x1="0" x2="600" y1={y} y2={y} className="chart__grid" />
      ))}
      <path d={refused || "M0 0"} className="chart__refused" />
      <path d={line || "M0 90"} className="chart__line" />
    </svg>
  );
}

export function Dashboard() {
  const { state, refresh } = useFeeds();
  const now = useNow();
  const [selected, setSelected] = useState<string | null>(null);
  const [sim, setSim] = useState<Sim>({ push: false, stale: false });
  const [simEvents, setSimEvents] = useState<EventRow[]>([]);
  const [history, setHistory] = useState<Record<string, (number | null)[]>>({});
  const { rows: liveEvents, source: eventSource, error: eventsError } = useEvents(state.mode === "live");

  const view = state.assets.find((a) => a.key === selected) ?? state.assets[0] ?? null;
  const simulating = sim.push || sim.stale;

  const report: SimReport | null = useMemo(() => {
    if (!view) return null;
    if (!simulating) return view.report;
    const evalNow = state.mode === "live" ? Math.floor(Date.now() / 1000) : (state.updatedAt ?? now);
    return evaluate(simulate(view.raw, sim, evalNow, state.config.maxAge), state.config, evalNow, view.baseline);
    // `now` is left out on purpose: re-judge when readings or toggles change, not every second.
  }, [view, sim, simulating, state.config, state.mode, state.updatedAt]);

  // Keep the last 60 judgements of every asset for the chart.
  const lastStamp = useRef<number | null>(null);
  useEffect(() => {
    if (!state.updatedAt || state.updatedAt === lastStamp.current) return;
    lastStamp.current = state.updatedAt;
    setHistory((prev) => {
      const next = { ...prev };
      for (const a of state.assets) {
        const p = a.report.verdict === Verdict.Accepted ? Number(a.report.price) / 10 ** PARALLAX_DECIMALS : null;
        next[a.key] = [...(prev[a.key] ?? []), p].slice(-60);
      }
      return next;
    });
  }, [state.updatedAt, state.assets]);

  // A simulated refusal goes in the events table, marked as simulated.
  const lastSimVerdict = useRef<string>("");
  useEffect(() => {
    if (!simulating || !report || !view) return;
    const sig = `${view.key}:${sim.push}:${sim.stale}:${report.verdict}:${report.outliers}`;
    if (sig === lastSimVerdict.current) return;
    lastSimVerdict.current = sig;
    const time = new Date().toISOString().slice(11, 19);
    const rows: EventRow[] = [];
    if (report.verdict !== Verdict.Accepted) {
      rows.push({
        id: `sim-${Date.now()}`,
        time,
        asset: view.symbol,
        check: REFUSAL_TEXT[report.verdict],
        detail: `Simulated · ${freshCount(report)} fresh source${freshCount(report) === 1 ? "" : "s"}`,
        txHash: null,
        simulated: true,
      });
    } else {
      for (const r of report.readings.filter((x) => x.status === ReadStatus.Outlier)) {
        rows.push({
          id: `sim-${Date.now()}-${r.label}`,
          time,
          asset: view.symbol,
          check: "Outlier dropped",
          detail: `Simulated · ${sourceName(r.label)} ${pct(r.deviationBps, 2)} from the median`,
          txHash: null,
          simulated: true,
        });
      }
    }
    if (rows.length) setSimEvents((prev) => [...rows, ...prev].slice(0, 10));
  }, [simulating, report, view, sim]);

  const [checkpoint, setCheckpoint] = useState<{ busy: boolean; hash?: string; error?: string }>({ busy: false });
  async function storeBaseline() {
    if (!liveParallax || !view) return;
    setCheckpoint({ busy: true });
    try {
      const signer = await connectVarial();
      const sent = await liveParallax.checkpoint(signer, view.asset);
      setCheckpoint({ busy: false, hash: sent.hash });
      refresh();
    } catch (e) {
      const text =
        e instanceof ContractCallError && e.code === 10
          ? `A baseline was stored less than ${duration(300)} ago. Try again a little later.`
          : e instanceof ContractCallError && e.code === 9
            ? "The guard has no price to store right now, so it kept the old baseline."
            : e instanceof ContractCallError && e.code === 13
              ? "Not every source agrees right now, so the guard kept the old baseline."
            : e instanceof Error
              ? e.message
              : String(e);
      setCheckpoint({ busy: false, error: text });
    }
  }

  const events = [...simEvents, ...liveEvents];
  const accepted = report?.verdict === Verdict.Accepted;
  const bodies: OrbitBody[] =
    report?.readings.map((r, i) => ({
      label: r.label,
      distance:
        r.status === ReadStatus.Outlier
          ? 1
          : r.status === ReadStatus.Agrees
            ? Math.min(1, r.deviationBps / state.config.maxSpreadBps) * 0.5 + i * 0.05
            : 0.2,
      tone: r.status === ReadStatus.Outlier ? "drift" : r.status === ReadStatus.Agrees ? "ok" : r.status === ReadStatus.Stale ? "muted" : "bad",
      faded: r.status === ReadStatus.Stale || r.status === ReadStatus.Unavailable,
    })) ?? [];
  const checks = report && view ? checksFor(report, view, state.config, state.mode === "live" ? now : (state.updatedAt ?? now)) : [];
  const readNow = state.mode === "live" ? now : (state.updatedAt ?? now);

  return (
    <div className="wrap dash">
      <header className="page-head">
        <p className="eyebrow">Live feeds</p>
        <h1>Every source, every check</h1>
        <p className="lead">The price Parallax gives a pool right now, and the reasons behind it.</p>
        <div className="mode-banner">
          {state.mode === "live" ? (
            <>
              <span className="chip chip--accent">
                <span className="dot dot--live" aria-hidden="true" />
                Reading testnet
              </span>
              <span className="small muted mono">
                {state.loading
                  ? "Loading…"
                  : `ledger ${state.ledger?.toLocaleString("en-US")} · read ${age(Math.max(0, now - (state.updatedAt ?? now)))} ago`}
              </span>
              {liveParallax && (
                <span className="small muted">
                  Contract <ContractLink id={liveParallax.contractId} />
                </span>
              )}
            </>
          ) : (
            <>
              <span className="chip chip--drift">
                <span className="dot" aria-hidden="true" />
                Demo data
              </span>
              <span className="small muted">
                {state.demoReason === "unreachable"
                  ? "Testnet couldn't be reached, so these are mock prices judged by the same rules."
                  : "Parallax isn't deployed from this build yet, so these are mock prices judged by the contract's rules."}
              </span>
            </>
          )}
          {state.error && state.mode === "live" && <span className="small" style={{ color: "var(--drift)" }}>Last read failed: {state.error}</span>}
        </div>
        {state.mode === "live" && (
          <p className="small muted" style={{ marginTop: 10 }}>
            These are the oracles' testnet feeds. Testnet prices can drift from market prices, and the guard judges them
            by the same rules it would use on mainnet.
          </p>
        )}
      </header>

      {state.loading && !view ? (
        <div className="panel panel__body">
          <span className="spinner" /> Reading the guard on testnet…
        </div>
      ) : !view || !report ? (
        <div className="panel panel__body">No assets are guarded yet.</div>
      ) : (
        <>
          <div className="asset-tabs" role="tablist" aria-label="Asset">
            {state.assets.map((a) => {
              const ok = a.report.verdict === Verdict.Accepted;
              const isSel = a.key === view.key;
              return (
                <button
                  key={a.key}
                  type="button"
                  role="tab"
                  aria-selected={isSel}
                  className={`asset-tab${isSel ? " is-selected" : ""}`}
                  onClick={() => {
                    setSelected(a.key);
                    setSim({ push: false, stale: false });
                    setCheckpoint({ busy: false });
                  }}
                >
                  <span className="asset-tab__pair">
                    {a.symbol} / USD{a.address ? <span className="asset-tab__tag">token</span> : null}
                  </span>
                  <span className="asset-tab__price">{ok ? usd(a.report.price) : "No price"}</span>
                  <span className={`asset-tab__status ${ok ? "is-ok" : "is-bad"}`}>● {ok ? "Live" : "Refused"}</span>
                </button>
              );
            })}
          </div>

          <div className="dash__top">
            <section className="panel dash__orbit" aria-label="Verdict">
              <div className="panel__head">
                <h2>{view.symbol} / USD orbit</h2>
                <span className="small muted">Wider orbit = further from median · faded = stale</span>
              </div>
              <div className="panel__body">
                <Orbit bodies={bodies} tone={accepted ? "ok" : "bad"} label={`Parallax price ${accepted ? usd(report.price) : "refused"}`}>
                  <div className="orbit__pair">Parallax price</div>
                  <div className="orbit__price">{accepted ? usd(report.price) : "No price"}</div>
                  <div className="orbit__note">
                    {accepted
                      ? `Median of ${report.sourcesUsed} · pools may borrow`
                      : `${REFUSAL_TEXT[report.verdict]} · borrows paused`}
                  </div>
                </Orbit>
                <div className="sim">
                  <button
                    type="button"
                    className="btn btn--ghost btn--small btn--toggle-drift"
                    aria-pressed={sim.push}
                    onClick={() => setSim((s) => ({ ...s, push: !s.push }))}
                  >
                    Push {sourceName(report.readings[Math.min(1, report.readings.length - 1)]?.label ?? "a source")} 6% off
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--small btn--toggle-stale"
                    aria-pressed={sim.stale}
                    onClick={() => setSim((s) => ({ ...s, stale: !s.stale }))}
                  >
                    Let {sourceName(report.readings[report.readings.length - 1]?.label ?? "a source")} go stale
                  </button>
                </div>
                <p className="small muted sim__note">
                  {simulating
                    ? "Simulating in this page only, with the contract's rules. Nothing is sent."
                    : "Simulations run in this page only. They never touch the contract."}
                </p>
              </div>
            </section>

            <div className="dash__side">
              <section className="panel" aria-labelledby="sources-title">
                <div className="panel__head">
                  <h2 id="sources-title">Sources</h2>
                  <span className="small muted">Normalized to {PARALLAX_DECIMALS} decimals</span>
                </div>
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th scope="col">Source</th>
                        <th scope="col">Price</th>
                        <th scope="col">Age</th>
                        <th scope="col">From median</th>
                        <th scope="col">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.readings.map((r, i) => {
                        const s = STATUS_VIEW[r.status];
                        const hasPrice = r.status !== ReadStatus.Unavailable;
                        const counted = r.status === ReadStatus.Agrees || r.status === ReadStatus.Outlier;
                        return (
                          <tr key={r.label}>
                            <td>{sourceName(r.label)}</td>
                            <td className="num">{hasPrice ? usd(r.price) : "—"}</td>
                            <td className="num" style={{ color: r.status === ReadStatus.Stale ? "var(--refused)" : undefined }}>
                              {hasPrice && r.timestamp ? age(readNow - r.timestamp) : "—"}
                              {hasPrice && r.timestamp ? (
                                <span className="small muted"> / {duration(view.raw[i]?.maxAge || state.config.maxAge)}</span>
                              ) : null}
                            </td>
                            <td className="num" style={{ color: r.status === ReadStatus.Outlier ? "var(--drift)" : undefined }}>
                              {counted ? pct(r.deviationBps, 2) : "—"}
                            </td>
                            <td>
                              <span className={`status status--${s.tone}`}>{s.text}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="panel" aria-labelledby="checks-title">
                <div className="panel__head">
                  <h2 id="checks-title">Checks on this read</h2>
                  <span className="small muted">{simulating ? "Simulated" : state.mode === "live" ? "From check() on chain" : "Demo"}</span>
                </div>
                <ul className="checks">
                  {checks.map((c) => (
                    <li key={c.name} className={c.pass === false ? "is-bad" : c.pass ? "is-ok" : "is-skip"}>
                      <span className="checks__mark" aria-hidden="true">
                        {c.pass === false ? "×" : c.pass ? "✓" : "–"}
                      </span>
                      <span className="checks__name">{c.name}</span>
                      <span className="checks__result">{c.pass === false ? "Refused" : c.pass ? "Pass" : "Skipped"}</span>
                      <span className="checks__detail">{c.detail}</span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </div>

          <div className="dash__mid">
            <div className="dash__side dash__side--fill">
              <section className="panel" aria-labelledby="chart-title">
                <div className="panel__head">
                  <h2 id="chart-title">{view.symbol} / USD · last {(history[view.key] ?? []).length} {(history[view.key] ?? []).length === 1 ? "read" : "reads"} this visit</h2>
                  <span className="small muted chart__legend">
                    <i className="legend-line" /> Parallax price <i className="legend-band" /> Refused
                  </span>
                </div>
                <div className="panel__body">
                  <Chart points={history[view.key] ?? []} />
                  <div className="chart__axis small muted mono">
                    <span>{state.mode === "live" ? "one read every 15 s" : "one read every 3 s"}</span>
                    <span>now</span>
                  </div>
                </div>
              </section>

              <section className="panel" aria-labelledby="events-title">
                <div className="panel__head">
                  <h2 id="events-title">Refusal events</h2>
                  <span className="small muted">
                    {state.mode === "live"
                      ? eventSource === "keeper"
                        ? "From the keeper's history"
                        : "From Stellar RPC · last 24 hours"
                      : "Each refusal emits an on-chain event naming the check that tripped"}
                  </span>
                </div>
                {events.length === 0 ? (
                  <p className="panel__body muted">
                    {state.mode === "live"
                      ? eventsError
                        ? `Events couldn't be read: ${eventsError}`
                        : "No refusals or dropped outliers in this window. Try a simulation above to see how one looks."
                      : "No events yet. Try a simulation above to see how one looks."}
                  </p>
                ) : (
                  <div className="table-wrap">
                    <table className="data">
                      <thead>
                        <tr>
                          <th scope="col">Time (UTC)</th>
                          <th scope="col">Asset</th>
                          <th scope="col">Check</th>
                          <th scope="col">Detail</th>
                          <th scope="col">Transaction</th>
                        </tr>
                      </thead>
                      <tbody>
                        {events.map((e) => (
                          <tr key={e.id}>
                            <td className="num">{e.time}</td>
                            <td>{e.asset}</td>
                            <td>
                              <span className={`status ${e.check === "Outlier dropped" ? "status--drift" : "status--bad"}`}>{e.check}</span>
                            </td>
                            <td className="muted-2">{e.detail}</td>
                            <td>{e.simulated ? <span className="muted small">simulated</span> : <TxLink hash={e.txHash} />}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>

            <section className="panel" aria-labelledby="settings-title">
              <div className="panel__head">
                <h2 id="settings-title">Guard settings</h2>
                <a className="small link" href={href("docs", "checks")}>What these mean</a>
              </div>
              <dl className="settings">
                <div>
                  <dt>Quorum</dt>
                  <dd>
                    {state.config.minQuorum} of {view.report.readings.length}
                  </dd>
                </div>
                <div>
                  <dt>Staleness</dt>
                  <dd>{duration(state.config.maxAge)}</dd>
                </div>
                <div>
                  <dt>Spread limit</dt>
                  <dd>{pct(state.config.maxSpreadBps)}</dd>
                </div>
                <div>
                  <dt>Outliers</dt>
                  <dd>{state.config.outlierPolicy === OutlierPolicy.Drop ? "Dropped if the rest agree" : "Any outlier refuses"}</dd>
                </div>
                <div>
                  <dt>Baseline</dt>
                  <dd>
                    {state.config.maxJumpBps
                      ? `${pct(state.config.maxJumpBps)} · up to ${duration(state.config.baselineMaxAge)} old`
                      : "Off"}
                  </dd>
                </div>
                <div>
                  <dt>Stored baseline</dt>
                  <dd>
                    {view.baseline ? `${usd(view.baseline.price)} · ${age(Math.max(0, readNow - view.baseline.timestamp))} ago` : "None yet"}
                  </dd>
                </div>
                <div>
                  <dt>Change delay</dt>
                  <dd>{duration(state.timelock)} timelock</dd>
                </div>
                <div>
                  <dt>Pending changes</dt>
                  <dd>{state.pending ? `${state.pending.change.type} · applies after ${new Date(state.pending.eta * 1000).toUTCString()}` : "None"}</dd>
                </div>
                <div>
                  <dt>Contract</dt>
                  <dd>{liveParallax ? <ContractLink id={liveParallax.contractId} /> : <span className="muted">Not deployed in this build</span>}</dd>
                </div>
              </dl>
              {state.mode === "live" && (
                <div className="panel__body checkpoint">
                  <button type="button" className="btn btn--ghost btn--small" onClick={storeBaseline} disabled={checkpoint.busy}>
                    {checkpoint.busy ? <><span className="spinner" /> Waiting for Varial…</> : "Store a baseline now"}
                  </button>
                  <p className="small muted">
                    Anyone can call checkpoint. It needs the Varial wallet (formerly Freighter) on Testnet and costs only a testnet fee.
                  </p>
                  {checkpoint.hash && (
                    <p className="small" style={{ color: "var(--accent)" }}>
                      Baseline stored · <TxLink hash={checkpoint.hash} />
                    </p>
                  )}
                  {checkpoint.error && <p className="small" style={{ color: "var(--refused)" }}>{checkpoint.error}</p>}
                </div>
              )}
            </section>
          </div>

          {deployment && (
            <p className="small muted dash__foot">
              Deployed {new Date(deployment.deployedAt).toUTCString()} by {short(deployment.deployer)}.
            </p>
          )}
        </>
      )}
    </div>
  );
}
