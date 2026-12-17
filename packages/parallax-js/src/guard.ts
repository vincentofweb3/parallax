/**
 * A line-for-line TypeScript port of the contract's guard (contracts/
 * parallax/src/guard.rs). The web app uses it to show "what if" scenarios
 * without touching the chain; the tests check it agrees with the contract's
 * own test cases.
 */

import { type Config, OutlierPolicy, ReadStatus, Verdict } from "./types.js";

export const FUTURE_TOLERANCE_SECS = 60;
const BPS = 10_000n;
const U32_MAX = 4_294_967_295;

/** One source's raw reading, already scaled to the guard's decimals. */
export interface RawReading {
  label: string;
  /** `null` when the source did not answer. */
  price: bigint | null;
  timestamp: number;
  /** This source's own staleness limit in seconds; 0 or absent uses `config.maxAge`. */
  maxAge?: number;
}

export interface SimReading {
  label: string;
  price: bigint;
  timestamp: number;
  status: ReadStatus;
  deviationBps: number;
}

export interface SimReport {
  verdict: Verdict;
  price: bigint;
  timestamp: number;
  sourcesUsed: number;
  outliers: number;
  baseline: bigint;
  /** The median of all fresh readings, before outliers were removed. */
  freshMedian: bigint;
  readings: SimReading[];
}

export function median(values: bigint[]): bigint | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const n = s.length;
  if (n % 2 === 1) return s[(n - 1) / 2];
  const a = s[n / 2 - 1];
  const b = s[n / 2];
  return a + (b - a) / 2n;
}

export function deviationBps(value: bigint, reference: bigint): number {
  if (reference <= 0n) return U32_MAX;
  const diff = value > reference ? value - reference : reference - value;
  const bps = (diff * BPS) / reference;
  return bps > BigInt(U32_MAX) ? U32_MAX : Number(bps);
}

export function clampTo(value: bigint, reference: bigint, maxBps: number): bigint {
  const delta = (reference * BigInt(maxBps)) / BPS;
  const hi = reference + delta;
  const lo = reference - delta > 0n ? reference - delta : 0n;
  return value > hi ? hi : value < lo ? lo : value;
}

/**
 * Whether every source was fresh, valid and agreed. `checkpoint` stores a
 * baseline only then: a majority can price an asset, but can't change what
 * the guard remembers.
 */
export function unanimous(report: { sourcesUsed: number; readings: readonly unknown[] }): boolean {
  return report.readings.length > 0 && report.sourcesUsed === report.readings.length;
}

/**
 * Evaluate readings exactly as the contract does.
 * `baseline` is the stored checkpoint, or `null` if there is none.
 */
export function evaluate(
  raw: RawReading[],
  config: Config,
  now: number,
  baseline: { price: bigint; timestamp: number } | null = null,
): SimReport {
  const readings: SimReading[] = raw.map((r) => ({
    label: r.label,
    price: r.price ?? 0n,
    timestamp: r.price === null ? 0 : r.timestamp,
    status: ReadStatus.Unavailable,
    deviationBps: 0,
  }));
  const report: SimReport = {
    verdict: Verdict.NoQuorum,
    price: 0n,
    timestamp: 0,
    sourcesUsed: 0,
    outliers: 0,
    baseline: 0n,
    freshMedian: 0n,
    readings,
  };

  const fresh: bigint[] = [];
  for (const r of readings) {
    const src = raw[readings.indexOf(r)];
    if (src.price === null) continue;
    if (src.price <= 0n) {
      r.status = ReadStatus.Invalid;
      continue;
    }
    if (src.timestamp > now + FUTURE_TOLERANCE_SECS) r.status = ReadStatus.Invalid;
    else if (now - src.timestamp > (src.maxAge || config.maxAge)) r.status = ReadStatus.Stale;
    else {
      r.status = ReadStatus.Agrees;
      fresh.push(src.price);
    }
  }

  if (fresh.length < config.minQuorum) return report;

  const first = median(fresh) ?? 0n;
  report.freshMedian = first;
  const agree: bigint[] = [];
  for (const r of readings) {
    if (r.status !== ReadStatus.Agrees) continue;
    r.deviationBps = deviationBps(r.price, first);
    if (r.deviationBps > config.maxSpreadBps) {
      r.status = ReadStatus.Outlier;
      report.outliers++;
    } else agree.push(r.price);
  }

  if (agree.length < config.minQuorum || (report.outliers > 0 && config.outlierPolicy === OutlierPolicy.Refuse)) {
    report.verdict = Verdict.Disagreement;
    return report;
  }
  const price = median(agree) ?? 0n;
  for (const r of readings) {
    if (r.status === ReadStatus.Agrees && deviationBps(r.price, price) > config.maxSpreadBps) {
      report.verdict = Verdict.Disagreement;
      return report;
    }
  }
  const oldest = Math.min(...readings.filter((r) => r.status === ReadStatus.Agrees).map((r) => r.timestamp));

  // An old baseline expires only when every source agrees. While any source
  // dissents or is missing, the last price they all agreed on still binds.
  if (config.maxJumpBps > 0) {
    const contested = agree.length < raw.length;
    if (baseline && (contested || now - baseline.timestamp <= config.baselineMaxAge)) {
      report.baseline = baseline.price;
      if (deviationBps(price, baseline.price) > config.maxJumpBps) {
        report.verdict = Verdict.BaselineJump;
        return report;
      }
    } else if (!baseline && contested) {
      report.verdict = Verdict.NoBaseline;
      return report;
    }
  }

  report.verdict = Verdict.Accepted;
  report.price = price;
  report.timestamp = oldest;
  report.sourcesUsed = agree.length;
  return report;
}

/** The settings used by the testnet deployment. */
export const DEFAULT_CONFIG: Config = {
  maxAge: 600,
  maxSpreadBps: 200,
  minQuorum: 2,
  outlierPolicy: OutlierPolicy.Drop,
  maxJumpBps: 2000,
  baselineMaxAge: 86_400,
};

/** Scale a decimal number (as a string or number) to `decimals`. */
export function toScaled(value: number | string, decimals: number): bigint {
  const [w, f = ""] = String(value).split(".");
  const frac = (f + "0".repeat(decimals)).slice(0, decimals);
  return BigInt(w) * 10n ** BigInt(decimals) + BigInt(frac || "0") * (w.startsWith("-") ? -1n : 1n);
}
