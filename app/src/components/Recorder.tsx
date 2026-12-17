import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useRef, useState } from "react";

import { DEFAULT_CONFIG, ReadStatus, Verdict, deviationBps, evaluate, toScaled } from "@parallax-oracle/client";

import { PARALLAX_DECIMALS } from "../lib/feeds";
import { pct, usd } from "../lib/format";
import { reducedMotion } from "../lib/hooks";

const FEEDS = ["thin_dex", "feed_b", "feed_c"];
const TRUTH = 1.06;
const LIE = 107;
const NOW = 1_771_761_600;
const { maxSpreadBps, maxJumpBps } = DEFAULT_CONFIG;

/** The paper: a log scale, so $1 and $100 both fit. */
const LOWEST = 0.5;
const HIGHEST = 170;
const MARGIN = { top: 56, bottom: 72 };
const SAMPLES = 900;
/** How long the paper keeps moving after the last change. */
const RUN_ON_MS = 1700;

const GRID = [0.1, 1, 10, 100].flatMap((d) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => n * d)).filter((p) => p > LOWEST && p < HIGHEST);

const scaled = (price: number) => toScaled(price.toFixed(PARALLAX_DECIMALS), PARALLAX_DECIMALS);
const MEMORY = scaled(TRUTH);

/** The guard's answer, from the same rules the contract runs, with $1.06 remembered an hour ago. */
function judge(prices: number[]) {
  return evaluate(
    prices.map((p, i) => ({ label: FEEDS[i], price: scaled(p), timestamp: NOW - 30 })),
    DEFAULT_CONFIG,
    NOW,
    { price: MEMORY, timestamp: NOW - 3600 },
  );
}
type Report = ReturnType<typeof judge>;

/** "101 times" or "35% away from", whichever reads better. */
function distance(price: bigint): string {
  const times = Number(price) / Number(MEMORY);
  return times >= 2 ? `${Math.round(times)} times` : `${Math.round(deviationBps(price, MEMORY) / 100)}% away from`;
}

/** How long the memory needs to follow every feed to `price`. Its first step can come at once. */
function walk(price: bigint): string {
  const target = Number(price);
  let memory = Number(MEMORY);
  let minutes = -5;
  while (Math.abs(target - memory) / memory > maxJumpBps / 10_000) {
    memory *= 1 + (Math.sign(target - memory) * maxJumpBps) / 10_000;
    minutes += 5;
  }
  if (minutes <= 0) return "";
  return `, so this lie needs ${minutes < 90 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`} in the open`;
}

function explain(report: Report): string {
  const { verdict, readings, outliers, freshMedian } = report;
  if (verdict === Verdict.Disagreement) return `No two feeds are within ${pct(maxSpreadBps)} of each other, so there is nothing to trust.`;
  if (verdict === Verdict.BaselineJump && outliers > 0)
    return `Two feeds agree, and they win the vote. But their price is ${distance(freshMedian)} the last one all three agreed on, so the pool gets nothing to lend against.`;
  if (verdict === Verdict.BaselineJump)
    return `Nobody is left to disagree, but this is ${distance(freshMedian)} the last price they agreed on. The memory follows by at most ${pct(maxJumpBps)} every five minutes${walk(freshMedian)}.`;
  const liar = readings.find((r) => r.status === ReadStatus.Outlier);
  if (liar) return `${liar.label} is dropped, because the other two agree. A pool that asked only ${liar.label} would now lend against ${usd(liar.price)}.`;
  return "All three feeds agree, so this is the price.";
}

function standing(report: Report, i: number): string {
  const out = report.readings[i].status === ReadStatus.Outlier;
  if (report.verdict === Verdict.Accepted) return out ? "dropped" : "counts";
  if (report.verdict === Verdict.BaselineJump) return out ? "outvoted" : "refused";
  return "no match";
}

/** An SVG path through samples that end at `x`. Gaps where there was no price. */
function trace(samples: number[], x: number, step: number, y: (ln: number) => number): string {
  let d = "";
  let pen = false;
  for (let k = Math.max(0, samples.length - Math.ceil(x / step) - 2); k < samples.length; k++) {
    const v = samples[k];
    if (Number.isNaN(v)) {
      pen = false;
      continue;
    }
    // Skip the middle of flat stretches.
    if (pen && v === samples[k - 1] && v === samples[k + 1]) continue;
    d += `${pen ? "L" : "M"}${(x - (samples.length - 1 - k) * step).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
  }
  return d;
}

/**
 * Three feeds drawn by a chart recorder. Each pen can be dragged to make its
 * feed lie; the thick line is what Parallax answers, and it breaks when there
 * is no price.
 */
export function Recorder() {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1440, h: 560 });
  const [prices, setPrices] = useState([TRUTH, TRUTH, TRUTH]);
  const [, redraw] = useState(0);

  const goals = useRef(prices.map(Math.log));
  const pens = useRef(prices.map(Math.log));
  const traces = useRef(FEEDS.map(() => Array<number>(SAMPLES).fill(Math.log(TRUTH))));
  const answers = useRef(Array<number>(SAMPLES).fill(Math.log(TRUTH)));
  const held = useRef<{ i: number; from: number; moved: boolean } | null>(null);
  const touched = useRef(false);
  const until = useRef(0);
  const raf = useRef(0);

  const sample = useCallback(() => {
    pens.current = pens.current.map((v, i) => {
      const gap = goals.current[i] - v;
      return Math.abs(gap) < 0.004 ? goals.current[i] : v + gap * (held.current?.i === i ? 0.6 : 0.3);
    });
    const report = judge(pens.current.map(Math.exp));
    const put = (row: number[], v: number) => {
      row.push(v);
      row.shift();
    };
    traces.current.forEach((row, i) => put(row, pens.current[i]));
    put(answers.current, report.verdict === Verdict.Accepted ? Math.log(Number(report.price) / 10 ** PARALLAX_DECIMALS) : NaN);
  }, []);

  const run = useCallback(() => {
    until.current = performance.now() + RUN_ON_MS;
    if (reducedMotion()) {
      pens.current = [...goals.current];
      for (let k = 0; k < 100; k++) sample();
      redraw((n) => n + 1);
      return;
    }
    if (raf.current) return;
    let last = performance.now();
    let owed = 0;
    const frame = (t: number) => {
      owed += Math.min(t - last, 60);
      last = t;
      for (; owed >= 1000 / 60; owed -= 1000 / 60) sample();
      redraw((n) => n + 1);
      raf.current = held.current || t < until.current ? requestAnimationFrame(frame) : 0;
    };
    raf.current = requestAnimationFrame(frame);
  }, [sample]);

  const set = useCallback(
    (i: number, price: number) => {
      const next = Math.min(LIE, Math.max(0.6, price));
      goals.current = goals.current.map((v, k) => (k === i ? Math.log(next) : v));
      setPrices((now) => now.map((p, k) => (k === i ? next : p)));
      run();
    },
    [run],
  );

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The first lie tells itself, so the page explains what the pens do.
  useEffect(() => {
    const id = window.setTimeout(() => !touched.current && set(0, LIE), reducedMotion() ? 0 : 900);
    return () => {
      window.clearTimeout(id);
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
  }, [set]);

  const { w, h } = size;
  const wide = w >= 1000;
  const gutter = Math.min(40, Math.max(20, w * 0.04));
  const left = Math.max(gutter, (w - 1200) / 2);
  const right = w - left;
  const span = Math.log(HIGHEST / LOWEST);
  const inner = h - MARGIN.top - MARGIN.bottom;
  const y = (ln: number) => MARGIN.top + (1 - (ln - Math.log(LOWEST)) / span) * inner;
  const gap = w < 640 ? 92 : 112;
  // Paper moved per sample, in pixels, at 60 samples a second.
  const step = w < 640 ? 1 : wide ? 2.5 : 2;
  const penX = FEEDS.map((_, i) => right - (wide ? 84 : 32) - (FEEDS.length - 1 - i) * gap);
  const bandTop = y(Math.log(TRUTH * (1 + maxJumpBps / 10_000)));
  const bandBottom = y(Math.log(TRUTH * (1 - maxJumpBps / 10_000)));

  function down(i: number, e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    touched.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    held.current = { i, from: e.clientY, moved: false };
  }
  function move(i: number, e: PointerEvent<HTMLDivElement>) {
    const hold = held.current;
    if (!hold || hold.i !== i || !box.current) return;
    if (!hold.moved && Math.abs(e.clientY - hold.from) < 4) return;
    hold.moved = true;
    const at = e.clientY - box.current.getBoundingClientRect().top;
    // The pen clicks into place at the true price.
    const snap = Math.abs(at - y(Math.log(TRUTH))) < 5;
    set(i, snap ? TRUTH : Math.exp(Math.log(LOWEST) + (1 - (at - MARGIN.top) / inner) * span));
  }
  function up(i: number) {
    const hold = held.current;
    held.current = null;
    if (hold && !hold.moved) set(i, prices[i] === TRUTH ? LIE : TRUTH);
    else if (hold) run();
  }
  function key(i: number, e: KeyboardEvent<HTMLDivElement>) {
    const next: Record<string, number> = {
      ArrowUp: prices[i] * 1.1,
      ArrowRight: prices[i] * 1.1,
      ArrowDown: prices[i] / 1.1,
      ArrowLeft: prices[i] / 1.1,
      PageUp: prices[i] * 2,
      PageDown: prices[i] / 2,
      Home: TRUTH,
      End: LIE,
      Enter: prices[i] === TRUTH ? LIE : TRUTH,
      " ": prices[i] === TRUTH ? LIE : TRUTH,
    };
    if (!(e.key in next)) return;
    e.preventDefault();
    touched.current = true;
    set(i, next[e.key]);
  }

  const report = judge(prices);
  const accepted = report.verdict === Verdict.Accepted;
  const lines = traces.current.map((row, i) => trace(row, penX[i], step, y));

  return (
    <>
      <div className="recorder" ref={box}>
        <svg width={w} height={h} aria-hidden="true">
          <defs>
            <linearGradient id="recorder-fade" gradientUnits="userSpaceOnUse" x1={wide ? left + 560 : 0} x2={wide ? left + 760 : 1} y1="0" y2="0">
              <stop offset="0" stopColor="#000" />
              <stop offset="1" stopColor="#fff" />
            </linearGradient>
            <mask id="recorder-clear" maskUnits="userSpaceOnUse" x="0" y="0" width={w} height={h}>
              <rect width={w} height={h} fill="url(#recorder-fade)" />
            </mask>
            <clipPath id="recorder-inside">
              <rect y={bandTop} width={w} height={Math.max(0, bandBottom - bandTop)} />
            </clipPath>
            <clipPath id="recorder-outside">
              <rect width={w} height={Math.max(0, bandTop)} />
              <rect y={bandBottom} width={w} height={Math.max(0, h - bandBottom)} />
            </clipPath>
          </defs>

          <g mask="url(#recorder-clear)">
            {GRID.map((p) => (
              <line
                key={p}
                className={Number.isInteger(Math.log10(p)) ? "paper is-major" : "paper"}
                x2={w}
                y1={y(Math.log(p))}
                y2={y(Math.log(p))}
              />
            ))}
          </g>

          <rect className="recorder__band" y={bandTop} width={w} height={Math.max(0, bandBottom - bandTop)} />
          {penX.map((x) => (
            <line key={x} className="recorder__rail" x1={x} x2={x} y1={y(Math.log(HIGHEST))} y2={y(Math.log(LOWEST))} />
          ))}
          <g mask="url(#recorder-clear)">
            <g clipPath="url(#recorder-inside)">
              {lines.map((d, i) => (
                <path key={FEEDS[i]} className="recorder__feed" d={d} />
              ))}
            </g>
          </g>
          <path className="recorder__answer" d={trace(answers.current, penX[2], step, y)} />
          <g mask="url(#recorder-clear)">
            <g clipPath="url(#recorder-outside)">
              {lines.map((d, i) => (
                <path key={FEEDS[i]} className="recorder__lie" d={d} />
              ))}
            </g>
          </g>

          {[1, 10, 100].map((p) => (
            <text key={p} className="recorder__scale" x={wide ? right : left} y={y(Math.log(p)) + (p === 1 ? 32 : -6)} textAnchor={wide ? "end" : "start"}>
              ${p}
            </text>
          ))}
          {penX.map((x, i) => {
            const at = y(pens.current[i]);
            const off = at < bandTop || at > bandBottom;
            return (
              <g key={FEEDS[i]} className={off ? "recorder__pen is-off" : "recorder__pen"}>
                <circle cx={x} cy={at} r="9" />
                <text x={x} y={at - 26}>
                  {usd(scaled(Math.exp(pens.current[i])))}
                </text>
                <text className="recorder__name" x={x} y={h - 36}>
                  {FEEDS[i]}
                </text>
                <text className="recorder__standing" x={x} y={h - 16}>
                  {standing(report, i)}
                </text>
              </g>
            );
          })}
          <text className="recorder__key" x={left} y={bandBottom + 24}>
            {wide && `Parallax's answer, and the ${pct(maxJumpBps)} around the last price all three agreed on`}
          </text>
        </svg>
        {FEEDS.map((name, i) => (
          <div
            key={name}
            className="recorder__handle"
            role="slider"
            tabIndex={0}
            aria-label={`Price ${name} reports`}
            aria-orientation="vertical"
            aria-valuemin={0.6}
            aria-valuemax={LIE}
            aria-valuenow={Number(prices[i].toFixed(2))}
            aria-valuetext={usd(scaled(prices[i]))}
            style={{ transform: `translate(${penX[i] - 24}px, ${y(pens.current[i]) - 24}px)` }}
            onPointerDown={(e) => down(i, e)}
            onPointerMove={(e) => move(i, e)}
            onPointerUp={() => up(i)}
            onPointerCancel={() => up(i)}
            onKeyDown={(e) => key(i, e)}
          />
        ))}
      </div>
      <div className="wrap readout">
        <div>
          <p>Parallax answers</p>
          <strong className={accepted ? undefined : "is-refused"}>{accepted ? usd(report.price) : "No price"}</strong>
        </div>
        <p className="readout__why" aria-live="polite">
          {explain(report)}
        </p>
        <p className="readout__hint">
          <strong>Drag a pen to make its feed lie, or tap it.</strong> Demo prices, judged in your browser by the contract's own rules.
        </p>
      </div>
    </>
  );
}
