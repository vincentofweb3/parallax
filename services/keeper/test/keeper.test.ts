import { ReadStatus, Verdict, type Report, otherAsset } from "@parallax-oracle/client";
import { describe, expect, it } from "vitest";

import { checkpointDue } from "../src/keeper.js";

const report = (verdict: Verdict): Report => ({
  asset: otherAsset("XLM"),
  verdict,
  price: 1_200_000n,
  timestamp: 1000,
  sourcesUsed: 2,
  outliers: 0,
  baseline: 0n,
  readings: ["reflector", "redstone"].map((label) => ({
    label,
    price: 1_200_000n,
    timestamp: 1000,
    status: ReadStatus.Agrees,
    deviationBps: 0,
  })),
});

describe("checkpointDue", () => {
  it("checkpoints an agreed price with no baseline", () => {
    expect(checkpointDue(report(Verdict.Accepted), null, 300, 1000)).toBe(true);
  });
  it("waits for the resolution", () => {
    expect(checkpointDue(report(Verdict.Accepted), 900, 300, 1000)).toBe(false);
    expect(checkpointDue(report(Verdict.Accepted), 700, 300, 1000)).toBe(true);
  });
  it("never sends a price that only a majority agrees on", () => {
    const agreed = report(Verdict.Accepted);
    const contested = {
      ...agreed,
      outliers: 1,
      readings: [...agreed.readings, { label: "chainlink", price: 9_000_000n, timestamp: 1000, status: ReadStatus.Outlier, deviationBps: 65_000 }],
    };
    expect(checkpointDue(contested, null, 300, 1000)).toBe(false);
    expect(checkpointDue(contested, 1, 300, 1000)).toBe(false);
  });
  it("never checkpoints a refused price", () => {
    for (const v of [Verdict.NoQuorum, Verdict.Disagreement, Verdict.BaselineJump, Verdict.NoBaseline, Verdict.UnknownAsset]) {
      expect(checkpointDue(report(v), null, 300, 1000)).toBe(false);
    }
  });
});
