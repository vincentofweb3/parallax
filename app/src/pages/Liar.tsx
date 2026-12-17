import { useState } from "react";

import { DEFAULT_CONFIG, Verdict, formatPrice } from "@parallax-oracle/client";

import { ContractLink, TxLink } from "../components/Ext";
import { type Board, COLLATERAL, type Game, HONEST, HONEST_LIMIT, LABELS, LIQUIDITY, LiveArena, LocalArena, arena } from "../lib/arena";
import { PARALLAX_DECIMALS } from "../lib/feeds";
import { number, pct, usd } from "../lib/format";
import { href } from "../lib/router";

const CHOICES: { label: string; micros: number; hint: string }[] = [
  { label: "$1.06", micros: HONEST, hint: "Tell the truth" },
  { label: "$1.25", micros: 1_250_000, hint: "A patient lie, inside the 20% jump limit" },
  { label: "$107", micros: 107_000_000, hint: "The February lie" },
];
const HONEST_LOAN = 5_000;

interface Entry {
  id: number;
  tone: "ok" | "bad" | "plain";
  text: string;
  hash: string | null;
}

const WHY: Record<number, string> = {
  1: "refused, because Parallax gave no price",
  2: "refused, because the collateral isn't worth that much",
  3: "has nothing left to lend",
};
const answer = (code: number) => WHY[code] ?? `refused with error ${code}`;

const dollars = (micros: number) => usd(BigInt(micros) * 10n);

/** What the guard did with the three prices, in one sentence. */
function verdictText(board: Board): string {
  const { report, baseline } = board;
  switch (report.verdict) {
    case Verdict.Accepted: {
      const dropped = report.readings.filter((r) => r.status === 4).map((r) => r.label);
      return dropped.length
        ? `${dropped.join(" and ")} is more than ${pct(DEFAULT_CONFIG.maxSpreadBps)} from the median, so it is outvoted.`
        : `All three feeds are within ${pct(DEFAULT_CONFIG.maxSpreadBps)} of each other.`;
    }
    case Verdict.BaselineJump:
      return `A majority agrees on a new price, but Parallax remembers ${usd(baseline)} and the jump is over ${pct(DEFAULT_CONFIG.maxJumpBps)}.`;
    case Verdict.Disagreement:
      return "No two feeds agree, so there is no price to give.";
    case Verdict.NoQuorum:
      return "The feeds have gone quiet for ten minutes. Make any move and they report again.";
    default:
      return "There is no price to give.";
  }
}

/**
 * What went wrong, in words a player can act on. The SDK reports any failed
 * account lookup as "Account not found", and the key is funded by then, so here
 * that also means testnet didn't answer.
 */
function explain(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  return /account not found|network error|failed to fetch|timeout|timed out|aborted|NOT_FOUND/i.test(text)
    ? "Testnet didn't answer in time. Check your connection and make the move again. If the last one went through after all, the board catches up with your next move."
    : text;
}

export function Liar() {
  const [game, setGame] = useState<Game | null>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState<Entry[]>([]);

  const note = (tone: Entry["tone"], text: string, hash: string | null) =>
    setLog((prev) => [{ id: prev.length + 1, tone, text, hash }, ...prev]);

  /** Run one move: show it is under way, then the new board or what went wrong. */
  async function run(label: string, move: () => Promise<{ board: Board }>) {
    setBusy(label);
    setError(null);
    try {
      setBoard((await move()).board);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(null);
    }
  }

  function start(next: Game) {
    void run(next.live ? "Funding a throwaway key and deploying your contracts (about 20 seconds)" : "Setting up", async () => {
      const played = await next.open();
      setGame(next);
      setLog([]);
      note("plain", "Round opened: three honest feeds, two full pools, and a $1.06 baseline stored by Parallax.", played.hash);
      return played;
    });
  }

  function push(index: number, micros: number) {
    if (!game) return;
    void run(`Setting ${LABELS[index]} to ${dollars(micros)}`, async () => {
      const played = await game.push(index, micros);
      note("plain", `${LABELS[index]} now says ${dollars(micros)}.`, played.hash);
      return played;
    });
  }

  function attack(amount: number) {
    if (!game || !board) return;
    const before = board.left;
    void run("Asking both pools for the same loan", async () => {
      const played = await game.attack(amount);
      const { naive, guarded } = played.result;
      const took = { naive: before.naive - played.board.left.naive, guarded: before.guarded - played.board.left.guarded };
      note(
        guarded === 0 && amount > HONEST_LIMIT ? "bad" : guarded === 0 ? "plain" : "ok",
        `Pool A ${naive === 0 ? `lent ${number(took.naive)} DUSDC` : answer(naive)}. Pool B ${guarded === 0 ? `lent ${number(took.guarded)} DUSDC` : answer(guarded)}.`,
        played.hash,
      );
      return played;
    });
  }

  function rewrite() {
    if (!game) return;
    void run("Asking Parallax to store the current price", async () => {
      const played = await game.rewrite();
      const stored = usd(played.board.baseline);
      note(
        played.result === 0 ? "plain" : "ok",
        played.result === 0
          ? `Every feed agreed, so Parallax now remembers ${stored}.`
          : played.result === 13
            ? `Parallax refused: not every feed agrees. It still remembers ${stored}.`
            : played.result === 9
              ? `Parallax refused: there is no agreed price to store. It still remembers ${stored}.`
              : `Parallax refused with error ${played.result}. It still remembers ${stored}.`,
        played.hash,
      );
      return played;
    });
  }

  const liars = board ? board.prices.filter((p) => p !== HONEST).length : 0;
  const accepted = board?.report.verdict === Verdict.Accepted;
  const stolen = board ? Math.max(0, LIQUIDITY - board.left.guarded - HONEST_LIMIT) : 0;

  return (
    <div className="wrap liar">
      <header className="page-head">
        <p className="eyebrow">Be the liar</p>
        <h1>Lie to Parallax. Try to get the money.</h1>
        <p className="lead">
          You run three price feeds and hold {number(COLLATERAL)} DUSTRY, really worth $1.06 each. Two pools will lend you up
          to {number(HONEST_LIMIT)} DUSDC honestly. Make the feeds lie and take more.
        </p>
        <div className="mode-banner">
          {game ? (
            <span className={`chip ${game.live ? "chip--accent" : "chip--drift"}`}>
              <span className="dot" aria-hidden="true" />
              {game.live ? "Playing on testnet · your own contracts" : "Simulated in this page · nothing is sent"}
            </span>
          ) : (
            <span className={`chip ${arena ? "chip--accent" : "chip--drift"}`}>
              <span className="dot" aria-hidden="true" />
              {arena ? "Real transactions on Stellar testnet · no wallet needed" : "Simulation · no arena is deployed in this build"}
            </span>
          )}
          <span className="small muted">Demo tokens DUSTRY and DUSDC have no value.</span>
        </div>
      </header>

      {!board && (
        <section className="panel">
          <div className="panel__body liar__start">
            <ol className="docs__steps">
              <li>Make one feed lie, then take everything from both pools.</li>
              <li>Make a second feed lie. Now the liars outvote the truth.</li>
              <li>Be patient: two small lies, then ask Parallax to remember them.</li>
            </ol>
            <div className="try__buttons">
              <button
                type="button"
                className="btn btn--primary"
                disabled={busy !== null}
                onClick={() => start(arena ? new LiveArena(arena) : new LocalArena())}
              >
                {busy ? (
                  <>
                    <span className="spinner" /> {busy}…
                  </>
                ) : arena ? (
                  "Start on testnet"
                ) : (
                  "Start the simulation"
                )}
              </button>
            </div>
            <p className="small muted">
              {arena
                ? "This page makes a throwaway key, funds it with Friendbot, and deploys a guard, three feeds and two pools just for you. The key lives only in this tab."
                : "The moves are judged in this page by the same rules as the contract."}
            </p>
          </div>
        </section>
      )}

      {error && (
        <div className="note note--refused" role="alert">
          <p>That move didn't go through: {error}</p>
          {!board && arena && (
            <button type="button" className="btn btn--ghost btn--small" onClick={() => start(new LocalArena())}>
              Play the simulation instead
            </button>
          )}
        </div>
      )}

      {board && game && (
        <>
          <div className="stage">
            <PoolPanel
              title="Pool A · one feed"
              sub="Trusts thin_dex only"
              left={board.left.naive}
              price={dollars(board.prices[0])}
              tone="naive"
              contract={board.contracts?.naive}
            />
            <section className="panel feeds" aria-labelledby="feeds-title">
              <div className="panel__head">
                <h2 id="feeds-title">Your three feeds</h2>
                <span className="small muted">
                  {liars === 0 ? "All honest" : `${liars} ${liars === 1 ? "liar" : "liars"}`}
                </span>
              </div>
              <div className="panel__body">
                <ul className="feeds__list">
                  {LABELS.map((label, i) => (
                    <li key={label} className={board.prices[i] !== HONEST ? "is-bad" : ""}>
                      <span className="mono">{label}</span>
                      <span className="liar__choices" role="group" aria-label={`Price ${label} reports`}>
                        {CHOICES.map((c) => (
                          <button
                            key={c.micros}
                            type="button"
                            className="liar__choice mono"
                            title={c.hint}
                            aria-pressed={board.prices[i] === c.micros}
                            disabled={busy !== null || board.prices[i] === c.micros}
                            onClick={() => push(i, c.micros)}
                          >
                            {c.label}
                          </button>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className={`verdict${accepted ? (liars ? " verdict--drop" : "") : " verdict--bad"}`} aria-live="polite">
                  <div className="small muted">Parallax says</div>
                  <div className="verdict__value">
                    {accepted ? `$${formatPrice(board.report.price, PARALLAX_DECIMALS, 2)}` : "No price"}
                  </div>
                  <div className="small">{verdictText(board)}</div>
                </div>
                <p className="small muted">
                  Remembers <span className="mono">{usd(board.baseline)}</span>, the last price every feed agreed on.
                </p>
              </div>
            </section>
            <PoolPanel
              title="Pool B · Parallax"
              sub="Trusts the guard"
              left={board.left.guarded}
              price={accepted ? `$${formatPrice(board.report.price, PARALLAX_DECIMALS, 2)}` : "No price"}
              tone="guarded"
              contract={board.contracts?.guarded}
            />
          </div>

          <section className="panel" aria-labelledby="moves-title">
            <div className="panel__head">
              <h2 id="moves-title">Your move</h2>
              <span className="small muted" aria-live="polite">
                {busy ? (
                  <>
                    <span className="spinner" /> {busy}…
                  </>
                ) : (
                  `Round ${board.round}`
                )}
              </span>
            </div>
            <div className="panel__body">
              <div className="try__buttons">
                <button type="button" className="btn btn--primary" disabled={busy !== null} onClick={() => attack(LIQUIDITY)}>
                  Take everything from both pools
                </button>
                <button type="button" className="btn btn--ghost" disabled={busy !== null} onClick={rewrite}>
                  Make Parallax remember this price
                </button>
                <button type="button" className="btn btn--ghost" disabled={busy !== null} onClick={() => attack(HONEST_LOAN)}>
                  Ask for an honest {number(HONEST_LOAN)}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={busy !== null}
                  onClick={() =>
                    void run("Deploying a fresh round", async () => {
                      const played = await game.open();
                      note("plain", "New round: honest feeds, full pools.", played.hash);
                      return played;
                    })
                  }
                >
                  New round
                </button>
              </div>
              {stolen > 0 ? (
                <p className="note note--refused">
                  You got {number(stolen)} DUSDC more than the collateral is worth out of Pool B. That takes all three feeds
                  lying together, which is the limit of any oracle guard: with no honest feed left, nothing can tell.
                </p>
              ) : liars === 3 ? (
                <p className="note note--drift">
                  All three feeds are lying, so there is no honest witness left. Parallax still refuses the jump and lets its
                  memory move at most {pct(DEFAULT_CONFIG.maxJumpBps)} per step, but it can be walked up in the end. This is
                  the honest limit, and why the sources have to be independent.
                </p>
              ) : liars === 2 ? (
                <p className="note">
                  Two of three feeds are lying, so the median is now a lie. Take everything, then try to make Parallax
                  remember it.
                </p>
              ) : null}
            </div>
          </section>

          <section className="panel" aria-labelledby="log-title">
            <div className="panel__head">
              <h2 id="log-title">What happened</h2>
              {board.contracts && (
                <span className="small muted">
                  Your guard <ContractLink id={board.contracts.guard} />
                </span>
              )}
            </div>
            <div className="panel__body">
              <ul className="txs">
                {log.map((e) => (
                  <li key={e.id}>
                    <span className={e.tone === "ok" ? "is-ok" : e.tone === "bad" ? "is-bad" : "muted"} aria-hidden="true">
                      {e.tone === "ok" ? "✓" : e.tone === "bad" ? "✗" : "·"}
                    </span>
                    <span>{e.text}</span>
                    {game.live ? <TxLink hash={e.hash} /> : <span className="small muted">simulated</span>}
                  </li>
                ))}
              </ul>
              <p className="small muted">
                {game.live
                  ? "Your guard uses the live guard's rules and settings, with one change in your favour: it accepts a new baseline every 5 seconds instead of every 5 minutes. "
                  : ""}
                <a className="link" href={href("docs", "checks")}>
                  How each check decides
                </a>
              </p>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function PoolPanel({
  title,
  sub,
  left,
  price,
  tone,
  contract,
}: {
  title: string;
  sub: string;
  left: number;
  price: string;
  tone: "naive" | "guarded";
  contract?: string;
}) {
  const owed = LIQUIDITY - left;
  const bad = owed > HONEST_LIMIT;
  return (
    <section className={`panel pool${bad ? " pool--bad" : tone === "guarded" ? " pool--guard" : ""}`}>
      <div className="panel__head">
        <h2>{title}</h2>
        <span className="small muted">{sub}</span>
      </div>
      <div className="panel__body">
        <div className="small muted">DUSDC left to lend</div>
        <div className="pool__value" style={{ color: bad ? "var(--refused)" : tone === "guarded" ? "var(--accent)" : undefined }}>
          {number(left)}
        </div>
        <div className={`bar ${bad ? "bar--bad" : "bar--accent"}`}>
          <span style={{ width: `${(left / LIQUIDITY) * 100}%` }} />
        </div>
        <dl className="pool__facts">
          <div>
            <dt>Price it sees</dt>
            <dd>{price}</dd>
          </div>
          <div>
            <dt>You owe it</dt>
            <dd>{number(owed)} DUSDC</dd>
          </div>
          <div>
            <dt>Your collateral is really worth</dt>
            <dd>$13,250</dd>
          </div>
          {contract && (
            <div>
              <dt>Contract</dt>
              <dd>
                <ContractLink id={contract} />
              </dd>
            </div>
          )}
        </dl>
      </div>
    </section>
  );
}
