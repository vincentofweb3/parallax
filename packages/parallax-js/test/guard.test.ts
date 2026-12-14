// Mirrors cases from contracts/parallax/src/test.rs so the TypeScript port
// and the contract cannot drift apart unnoticed.
import { describe, expect, it } from "vitest";

import { DEFAULT_CONFIG, OutlierPolicy, ReadStatus, Verdict, clampTo, evaluate, median, toScaled } from "../src/index.js";

const NOW = 1_771_761_600;
const px = (micros: number) => BigInt(micros) * 10n; // millionths -> 7 decimals
const three = (a: number, b: number, c: number, ages = [5, 5, 5]) => [
  { label: "reflector", price: px(a), timestamp: NOW - ages[0] },
  { label: "redstone", price: px(b), timestamp: NOW - ages[1] },
  { label: "chainlink", price: px(c), timestamp: NOW - ages[2] },
];

describe("guard port", () => {
  it("takes the median of three", () => {
    const r = evaluate(three(120_000, 121_000, 119_500, [10, 20, 30]), DEFAULT_CONFIG, NOW);
    expect(r.verdict).toBe(Verdict.Accepted);
    expect(r.price).toBe(px(120_000));
    expect(r.timestamp).toBe(NOW - 30);
  });

  it("drops one poisoned source", () => {
    const r = evaluate(three(12_000_000, 120_000, 120_400), DEFAULT_CONFIG, NOW);
    expect(r.price).toBe(px(120_200));
    expect(r.outliers).toBe(1);
    expect(r.readings[0].status).toBe(ReadStatus.Outlier);
  });

  it("refuses under the Refuse policy", () => {
    const r = evaluate(three(12_000_000, 120_000, 120_400), { ...DEFAULT_CONFIG, outlierPolicy: OutlierPolicy.Refuse }, NOW);
    expect(r.verdict).toBe(Verdict.Disagreement);
  });

  it("refuses when no two agree", () => {
    expect(evaluate(three(100_000, 150_000, 200_000), DEFAULT_CONFIG, NOW).verdict).toBe(Verdict.Disagreement);
  });

  it("needs a quorum of fresh sources", () => {
    expect(evaluate(three(120_000, 120_000, 120_000, [5, 1200, 1300]), DEFAULT_CONFIG, NOW).verdict).toBe(Verdict.NoQuorum);
  });

  it("lets each source have its own staleness limit", () => {
    const heartbeats = (ages: number[]) =>
      three(120_000, 120_100, 119_900, ages).map((r, i) => ({ ...r, maxAge: [0, 22_200, 87_000][i] }));
    const ok = evaluate(heartbeats([60, 7_200, 18_000]), DEFAULT_CONFIG, NOW);
    expect(ok.verdict).toBe(Verdict.Accepted);
    expect(ok.sourcesUsed).toBe(3);
    expect(ok.price).toBe(px(120_000));
    const r = evaluate(heartbeats([1_200, 25_200, 18_000]), DEFAULT_CONFIG, NOW);
    expect(r.verdict).toBe(Verdict.NoQuorum);
    expect(r.readings.map((x) => x.status)).toEqual([ReadStatus.Stale, ReadStatus.Stale, ReadStatus.Agrees]);
  });

  it("treats future and non-positive prices as invalid", () => {
    const raw = three(120_000, 120_000, 120_000);
    raw[0].timestamp = NOW + 3600;
    raw[1].price = 0n;
    const r = evaluate(raw, DEFAULT_CONFIG, NOW);
    expect(r.readings[0].status).toBe(ReadStatus.Invalid);
    expect(r.readings[1].status).toBe(ReadStatus.Invalid);
    expect(r.verdict).toBe(Verdict.NoQuorum);
  });

  it("refuses a coordinated jump from the baseline", () => {
    const r = evaluate(three(150_000, 150_000, 100_000), DEFAULT_CONFIG, NOW, { price: px(100_000), timestamp: NOW - 60 });
    expect(r.verdict).toBe(Verdict.BaselineJump);
  });

  it("replays February: one pumped feed is ignored", () => {
    const r = evaluate(three(107_000_000, 1_060_000, 1_060_000), DEFAULT_CONFIG, NOW, {
      price: px(1_060_000),
      timestamp: NOW - 60,
    });
    expect(r.verdict).toBe(Verdict.Accepted);
    expect(r.price).toBe(px(1_060_000));
  });

  it("helpers match the contract", () => {
    expect(median([3n, 1n, 2n])).toBe(2n);
    expect(median([1n, 4n])).toBe(2n);
    expect(clampTo(150n, 100n, 2000)).toBe(120n);
    expect(toScaled("1.06", 7)).toBe(10_600_000n);
    expect(toScaled(107, 7)).toBe(1_070_000_000n);
  });
});
