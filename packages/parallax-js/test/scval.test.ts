import { Keypair, StrKey, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";

import {
  OutlierPolicy,
  Verdict,
  assetToScVal,
  changeToScVal,
  configToScVal,
  contractErrorCode,
  decodeEvent,
  formatPrice,
  nativeToAsset,
  nativeToConfig,
  nativeToReport,
  nativeToSource,
  otherAsset,
  sourceToScVal,
  stellarAsset,
} from "../src/index.js";

const contractId = StrKey.encodeContract(Buffer.alloc(32, 7));
const account = Keypair.random().publicKey();

describe("assets", () => {
  it("round-trips both variants", () => {
    for (const a of [otherAsset("XLM"), stellarAsset(contractId), stellarAsset(account)]) {
      expect(nativeToAsset(scValToNative(assetToScVal(a)))).toEqual(a);
    }
  });

  it("encodes as a tagged vector", () => {
    const v = assetToScVal(otherAsset("BTC"));
    expect(scValToNative(v)).toEqual(["Other", "BTC"]);
  });
});

describe("structs", () => {
  it("sorts map keys as Soroban requires", () => {
    const v = configToScVal({
      maxAge: 600,
      maxSpreadBps: 200,
      minQuorum: 2,
      outlierPolicy: OutlierPolicy.Drop,
      maxJumpBps: 2000,
      baselineMaxAge: 86400,
    });
    const keys = Object.keys(scValToNative(v) as object);
    expect(keys).toEqual([...keys].sort());
  });

  it("round-trips a config", () => {
    const c = {
      maxAge: 600,
      maxSpreadBps: 150,
      minQuorum: 3,
      outlierPolicy: OutlierPolicy.Refuse,
      maxJumpBps: 0,
      baselineMaxAge: 1,
    };
    expect(nativeToConfig(scValToNative(configToScVal(c)))).toEqual(c);
  });

  it("round-trips every feed type", () => {
    const sources = [
      { label: "reflector", decimals: 14, maxAge: 0, feed: { type: "Sep40" as const, oracle: contractId, asset: otherAsset("XLM") } },
      { label: "redstone", decimals: 8, maxAge: 21_600, feed: { type: "RedStone" as const, adapter: contractId, feedId: "XLM" } },
      {
        label: "chainlink",
        decimals: 18,
        maxAge: 0,
        feed: { type: "Chainlink" as const, proxy: contractId, dataId: "01a0b4d920000332" + "0".repeat(48) },
      },
    ];
    for (const s of sources) expect(nativeToSource(scValToNative(sourceToScVal(s)))).toEqual(s);
  });

  it("rejects a malformed data id", () => {
    expect(() =>
      sourceToScVal({ label: "x", decimals: 18, maxAge: 0, feed: { type: "Chainlink", proxy: contractId, dataId: "abc" } }),
    ).toThrow(/64 hex/);
  });

  it("encodes changes as tagged vectors", () => {
    expect(scValToNative(changeToScVal({ type: "Timelock", seconds: 60 }))).toEqual(["Timelock", 60n]);
    expect(scValToNative(changeToScVal({ type: "RemoveAsset", asset: otherAsset("XLM") }))).toEqual([
      "RemoveAsset",
      ["Other", "XLM"],
    ]);
  });
});

describe("reports", () => {
  it("decodes a report", () => {
    const r = nativeToReport({
      asset: ["Other", "XLM"],
      verdict: 3,
      price: 0n,
      timestamp: 0n,
      sources_used: 0,
      outliers: 2,
      baseline: 0n,
      readings: [{ label: "reflector", price: 1200000n, timestamp: 100n, status: 4, deviation_bps: 5000 }],
    });
    expect(r.verdict).toBe(Verdict.Disagreement);
    expect(r.readings[0].deviationBps).toBe(5000);
    expect(r.readings[0].price).toBe(1200000n);
  });
});

describe("events", () => {
  it("decodes a refusal", () => {
    const topics = [xdr.ScVal.scvSymbol("refused"), assetToScVal(otherAsset("XLM"))];
    const value = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("fresh"), val: xdr.ScVal.scvU32(1) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("verdict"), val: xdr.ScVal.scvU32(2) }),
    ]);
    expect(decodeEvent(topics, value)).toEqual({
      kind: "refused",
      asset: otherAsset("XLM"),
      verdict: Verdict.NoQuorum,
      fresh: 1,
    });
  });

  it("ignores other contracts' events", () => {
    expect(decodeEvent([xdr.ScVal.scvSymbol("transfer")], xdr.ScVal.scvVoid())).toBeNull();
  });
});

describe("helpers", () => {
  it("formats prices exactly", () => {
    expect(formatPrice(10_600_000n, 7)).toBe("1.06");
    expect(formatPrice(1_070_000_000n, 7)).toBe("107");
    expect(formatPrice(1_234_567_891_234n, 7, 2)).toBe("123,456.78");
  });

  it("finds contract error codes", () => {
    expect(contractErrorCode("HostError: Error(Contract, #10)")).toBe(10);
    expect(contractErrorCode("nothing here")).toBeUndefined();
  });
});
