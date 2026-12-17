import { useState } from "react";

import { DEFAULT_CONFIG, ReadStatus, Verdict, evaluate, toScaled } from "@parallax-oracle/client";

import { PARALLAX_DECIMALS } from "../lib/feeds";
import { age, duration, number, pct, usd } from "../lib/format";

const { maxAge, minQuorum, maxSpreadBps, maxJumpBps } = DEFAULT_CONFIG;
const NOW = 1_771_761_600;
const TRUTH = toScaled("1.06", PARALLAX_DECIMALS);
const LIE = toScaled("107", PARALLAX_DECIMALS);
const FEEDS = [
  { label: "thin_dex", ago: 12 },
  { label: "feed_b", ago: 30 },
  { label: "feed_c", ago: 41 },
];

const off = (bps: number) => (bps === 0 ? "0%" : `${number(Math.round(bps / 100))}%`);

/** One price request followed from the question to the answer, computed by the guard's own rules. */
export function WorkedRead() {
  const [liars, setLiars] = useState(1);
  const report = evaluate(
    FEEDS.map((f, i) => ({ label: f.label, price: i < liars ? LIE : TRUTH, timestamp: NOW - f.ago })),
    DEFAULT_CONFIG,
    NOW,
    { price: TRUTH, timestamp: NOW - 3600 },
  );
  const accepted = report.verdict === Verdict.Accepted;
  const agreed = accepted ? report.price : report.freshMedian;
  const dropped = report.readings.map((r) => r.status === ReadStatus.Outlier);
  const counted = dropped.filter((d) => !d).length;

  return (
    <div className="worked">
      <div className="worked__switch" role="group" aria-label="Example">
        {[1, 2].map((n) => (
          <button key={n} type="button" aria-pressed={liars === n} onClick={() => setLiars(n)}>
            {n === 1 ? "One feed lies" : "Two feeds lie"}
          </button>
        ))}
      </div>
      <table>
        <thead>
          <tr>
            <td />
            {FEEDS.map((f) => (
              <th key={f.label} scope="col">
                {f.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">
              Ask every feed
              <span>All of them, at the moment the pool asks</span>
            </th>
            {report.readings.map((r) => (
              <td key={r.label}>{usd(r.price)}</td>
            ))}
          </tr>
          <tr>
            <th scope="row">
              Throw out old answers
              <span>Older than {duration(maxAge)}, or the feed's own update interval</span>
            </th>
            {FEEDS.map((f) => (
              <td key={f.label}>{age(f.ago)} old</td>
            ))}
          </tr>
          <tr>
            <th scope="row">
              Drop the odd one out
              <span>More than {pct(maxSpreadBps)} from the middle answer</span>
            </th>
            {report.readings.map((r, i) => (
              <td key={r.label} className={dropped[i] ? "is-bad" : undefined}>
                {dropped[i] ? `${off(r.deviationBps)} off, dropped` : `${off(r.deviationBps)} off`}
              </td>
            ))}
          </tr>
          <tr>
            <th scope="row">
              Count who is left
              <span>At least {minQuorum} feeds have to agree</span>
            </th>
            <td colSpan={3}>
              {counted} agree on {usd(agreed)}
            </td>
          </tr>
          <tr>
            <th scope="row">
              Check the memory
              <span>Within {pct(maxJumpBps)} of the last price every feed agreed on</span>
            </th>
            <td colSpan={3} className={accepted ? undefined : "is-bad"}>
              {usd(agreed)} now, {usd(TRUTH)} remembered
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Answer the pool</th>
            <td colSpan={3}>
              <strong className={accepted ? undefined : "is-bad"}>{accepted ? usd(report.price) : "No price"}</strong>
              <span>{accepted ? "The pool lends against this" : "The pool can't lend against this token"}</span>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
