import { type PointerEvent, useEffect, useRef, useState } from "react";

import { DEFAULT_CONFIG, toScaled } from "@parallax-oracle/client";

import { PARALLAX_DECIMALS } from "../lib/feeds";
import { usd } from "../lib/format";

const TRUTH = 1.06;
const LIE = 107;
const STEP_UP = 1 + DEFAULT_CONFIG.maxJumpBps / 10_000;
/** The contract's shortest gap between two moves of the remembered price. */
const EVERY_MIN = 5;
const END_MIN = 125;
const LOWEST = 0.8;
const HIGHEST = 190;
const HEIGHT = 380;
const TIP = 208;
const PLOT = { top: 12, bottom: 340 };
const GRID = [1, 10, 100].flatMap((d) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => n * d)).filter((p) => p < HIGHEST);

/**
 * The most a pool could be told `minutes` after every feed starts lying: the
 * memory takes one step up every five minutes, and an answer may sit one step
 * above the memory.
 */
const allLying = (minutes: number) => Math.min(LIE, TRUTH * STEP_UP ** (Math.floor(minutes / EVERY_MIN) + 2));

const text = (price: number) => usd(toScaled(price.toFixed(PARALLAX_DECIMALS), PARALLAX_DECIMALS));
const clock = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`);

const y = (price: number) =>
  PLOT.bottom - (Math.log(price / LOWEST) / Math.log(HIGHEST / LOWEST)) * (PLOT.bottom - PLOT.top);

/** The highest price each kind of lie can reach over two hours, on the same paper as the recorder. */
export function LieChart() {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(1200);
  const [at, setAt] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setW(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const left = 44;
  const x = (min: number) => left + (min / END_MIN) * (w - left);
  const narrow = w < 640;
  const two = TRUTH * STEP_UP;
  // The paper above and to the left of the stairs is empty, so the tip sits there when it fits.
  const tip = at === null ? 0 : x(at) > TIP + 24 ? x(at) - TIP - 12 : Math.min(x(at) + 12, w - TIP);

  let stairs = `M${x(0)} ${y(TRUTH)}`;
  for (let min = 0; min <= END_MIN; min += EVERY_MIN) stairs += `V${y(allLying(min)).toFixed(1)}H${x(Math.min(END_MIN, min + EVERY_MIN)).toFixed(1)}`;

  function move(e: PointerEvent<HTMLDivElement>) {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const min = Math.round((((px - left) / (w - left)) * END_MIN) / EVERY_MIN) * EVERY_MIN;
    setAt(min >= 0 && min <= END_MIN ? min : null);
  }

  return (
    <figure className="reach">
      <figcaption>The highest price a pool could be told after the lie starts, when the truth is {text(TRUTH)}</figcaption>
      <div className="reach__plot" ref={box} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        <svg
          width={w}
          height={HEIGHT}
          role="img"
          aria-label={`A pool that asks one feed is told ${text(LIE)} at once. On Parallax, one lying feed leaves it at ${text(TRUTH)}, two reach at most ${text(two)}, and three need two hours to reach ${text(LIE)}.`}
        >
          {GRID.map((p) => (
            <line key={p} className={Number.isInteger(Math.log10(p)) ? "paper is-major" : "paper"} x1={left} x2={w} y1={y(p)} y2={y(p)} />
          ))}
          {[1, 10, 100].map((p) => (
            <text key={p} className="is-axis" x={0} y={y(p) + 5}>
              ${p}
            </text>
          ))}
          {(narrow ? [0, 60, 120] : [0, 30, 60, 90, 120]).map((min) => (
            <text key={min} className="is-axis" x={x(min)} y={HEIGHT - 8} textAnchor={min === 0 ? "start" : narrow && min === 120 ? "end" : "middle"}>
              {min === 0 ? "Start" : clock(min)}
            </text>
          ))}

          <path className="reach__one-feed" d={`M${x(0)} ${y(TRUTH)}V${y(LIE)}H${w}`} />
          <path className="reach__two" d={`M${x(0)} ${y(two)}H${w}`} />
          <path className="reach__single" d={`M${x(0)} ${y(TRUTH)}H${w}`} />
          <path className="reach__all" d={stairs} />

          <text x={x(0) + 12} y={y(LIE) - 10}>
            {narrow ? "No Parallax, one feed: at once" : "A pool that asks one feed, without Parallax: at once"}
          </text>
          <text x={narrow ? w : x(62)} y={y(allLying(60)) + (narrow ? 40 : 24)} textAnchor={narrow ? "end" : "start"}>
            All three feeds lie: 2 hours
          </text>
          <text x={w} y={y(two) - 8} textAnchor="end">
            Two feeds lie: never past {text(two)}
          </text>
          <text x={w} y={y(TRUTH) + 20} textAnchor="end">
            One feed lies: stays at {text(TRUTH)}
          </text>

          {at !== null && (
            <g className="reach__cross">
              <line x1={x(at)} x2={x(at)} y1={PLOT.top} y2={PLOT.bottom} />
              <circle cx={x(at)} cy={y(allLying(at))} r="5" />
            </g>
          )}
        </svg>
        {at !== null && (
          <dl className="reach__tip" style={{ left: tip, width: TIP }}>
            <div>
              <dt>{at === 0 ? "At the start" : `After ${clock(at)}`}</dt>
            </div>
            <div>
              <dt>Without Parallax</dt>
              <dd>{text(LIE)}</dd>
            </div>
            <div>
              <dt>Three lie</dt>
              <dd>{text(allLying(at))}</dd>
            </div>
            <div>
              <dt>Two lie</dt>
              <dd>{text(two)}</dd>
            </div>
            <div>
              <dt>One lies</dt>
              <dd>{text(TRUTH)}</dd>
            </div>
          </dl>
        )}
      </div>
    </figure>
  );
}
