import { useState } from "react";

import { StrKey } from "@stellar/stellar-sdk";
import { ReadStatus, Verdict } from "@parallax-oracle/client";

import { sourceName } from "../lib/feeds";
import { usd } from "../lib/format";
import { explorer, short } from "../lib/network";
import { type PoolNetwork, type PoolReport, SAMPLE_POOLS, checkPool } from "../lib/pools";
import { Ext } from "./Ext";

const POOL_STATUS: Record<number, string> = {
  0: "Admin active",
  1: "Active",
  2: "Admin on ice",
  3: "On ice",
  4: "Admin frozen",
  5: "Frozen",
  6: "Setup",
};

export function PoolCheck() {
  const [id, setId] = useState("");
  const [on, setOn] = useState<PoolNetwork>("mainnet");
  const [state, setState] = useState<{ busy: boolean; report?: PoolReport; error?: string }>({ busy: false });

  async function check(poolId: string, where: PoolNetwork) {
    const trimmed = poolId.trim();
    setId(trimmed);
    setOn(where);
    if (!StrKey.isValidContract(trimmed)) {
      setState({ busy: false, error: "That isn't a contract ID. It should start with C and be 56 characters long." });
      return;
    }
    setState({ busy: true });
    try {
      setState({ busy: false, report: await checkPool(trimmed, where) });
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      setState({
        busy: false,
        error: /get_config|non-existent|MissingValue|not found/i.test(text)
          ? `That contract doesn't answer like a Blend v2 pool on ${where}.`
          : `The pool couldn't be read: ${text}`,
      });
    }
  }

  return (
    <section className="panel pool-check" aria-labelledby="pool-title">
      <div className="panel__head">
        <h2 id="pool-title">Check a pool</h2>
        <span className="small muted">Mainnet or testnet · free read · no wallet</span>
      </div>
      <div className="panel__body">
        <p className="muted-2">
          See which oracle a Blend v2 pool trusts right now, and whether a second, independent network prices the same
          tokens. Pick one of Blend's own pools or paste any pool's contract ID.
        </p>
        <div className="pool-check__actions">
          {SAMPLE_POOLS.map((p) => (
            <button
              key={p.id}
              type="button"
              className="btn btn--ghost btn--small"
              disabled={state.busy}
              onClick={() => void check(p.id, p.on)}
            >
              {p.name}
            </button>
          ))}
        </div>
        <form
          className="pool-check__form"
          onSubmit={(e) => {
            e.preventDefault();
            void check(id, on);
          }}
        >
          <label className="field">
            Pool contract ID
            <input
              className="input"
              value={id}
              onChange={(e) => setId(e.target.value)}
              placeholder="C…"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={Boolean(state.error)}
            />
          </label>
          <div className="pool-check__actions">
            <label className="field pool-check__network">
              Network
              <select className="input" value={on} onChange={(e) => setOn(e.target.value as PoolNetwork)}>
                <option value="mainnet">Mainnet</option>
                <option value="testnet">Testnet</option>
              </select>
            </label>
            <button type="submit" className="btn btn--primary btn--small" disabled={state.busy || !id.trim()}>
              {state.busy ? <><span className="spinner" /> Reading the pool…</> : "Check pool"}
            </button>
          </div>
        </form>
        {state.error && <p className="note note--refused" role="alert">{state.error}</p>}
        {state.report && <Result report={state.report} />}
      </div>
    </section>
  );
}

function Result({ report }: { report: PoolReport }) {
  const { behind, reserves, usesParallax, on } = report;
  const link = (address: string) => (
    <Ext to={explorer.contract(address, on)} className="mono">
      {short(address, 6, 4)}
    </Ext>
  );
  const single = behind?.length === 1;
  const guardable = reserves.filter((r) => r.guard.verdict === Verdict.Accepted).length;
  return (
    <div className={`pool-check__result${usesParallax ? " is-ok" : " is-drift"}`} aria-live="polite">
      <div className="pool-check__title">
        <strong>
          {link(report.id)} <span className="small muted">on {on}</span>
        </strong>
        <span className={`status ${usesParallax ? "status--ok" : "status--drift"}`}>
          {usesParallax ? "Guarded by Parallax" : single ? "One oracle, no second opinion" : "Not on Parallax"}
        </span>
      </div>
      <dl className="settings">
        <div>
          <dt>Oracle the pool calls</dt>
          <dd>{link(report.oracle)}</dd>
        </div>
        <div>
          <dt>Where its prices come from</dt>
          <dd>
            {usesParallax
              ? "Several oracle networks, through Parallax"
              : behind
                ? behind.map((b) => b.name).join(" and ")
                : "This oracle contract doesn't list its sources"}
          </dd>
        </div>
        <div>
          <dt>Pool status</dt>
          <dd>{POOL_STATUS[report.status] ?? report.status}</dd>
        </div>
      </dl>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th scope="col">Token</th>
              <th scope="col">Pool's price now</th>
              <th scope="col">Independent networks pricing it</th>
              <th scope="col">What Parallax would answer</th>
            </tr>
          </thead>
          <tbody>
            {reserves.map((r) => {
              const fresh = r.guard.readings.filter((x) => x.status === ReadStatus.Agrees || x.status === ReadStatus.Outlier);
              return (
                <tr key={r.address}>
                  <td className="mono">{r.symbol}</td>
                  <td className="num">{r.poolPrice ? usd(r.poolPrice.price) : "No price"}</td>
                  <td className="small">
                    {fresh.length ? fresh.map((x) => `${sourceName(x.label)} ${usd(x.price)}`).join(" · ") : "None found"}
                  </td>
                  <td>
                    {r.guard.verdict === Verdict.Accepted ? (
                      <span className="status status--ok">{usd(r.guard.price)}</span>
                    ) : fresh.length < 2 ? (
                      <span className="status status--muted">Needs a second source</span>
                    ) : (
                      <span className="status status--drift">No price · sources disagree</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="small muted-2">
        {usesParallax
          ? "Every price this pool uses needs several independent networks to agree."
          : `${guardable} of ${reserves.length} tokens here are priced by two networks that agree right now, so a new pool could list them behind Parallax. An existing pool can't switch: Blend fixes a pool's oracle when the pool is created.`}
      </p>
      <p className="small muted">
        RedStone feeds are matched by token symbol, so confirm the issuer before relying on a match. Read live from{" "}
        {on}, judged in this page by the guard's rules.{on === "mainnet" ? " Parallax itself runs on testnet only." : ""}
      </p>
    </div>
  );
}
