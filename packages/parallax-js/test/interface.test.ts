// The client encodes calls and decodes results by hand (src/scval.ts). These
// tests hold it to the compiled contract's own interface: every call the
// client makes is encoded byte for byte as the contract's spec encodes it,
// every result the contract can return decodes, and every enum, error code and
// event lines up. The interface is written from the wasm by
// `stellar contract info interface`, and CI checks the committed copy against
// each build.

import { readFileSync } from "node:fs";

import { StrKey, contract, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";

import * as exported from "../src/index.js";
import {
  type Asset,
  type Change,
  type Config,
  OutlierPolicy,
  PARALLAX_ERRORS,
  ParallaxClient,
  ReadStatus,
  type Report,
  type Signer,
  type Source,
  TESTNET,
  Verdict,
  decodeEvent,
  otherAsset,
  stellarAsset,
} from "../src/index.js";

const spec = new contract.Spec(
  readFileSync(new URL("../../../contracts/parallax/interface.b64", import.meta.url), "utf8").trim(),
);

type Native = Record<string, unknown>;
// Spec entries are typed per XDR arm; these tests only read names off them.
type Entry = any;

const contractId = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
const ORACLE = contractId(1);
const PROXY = contractId(2);
const ADAPTER = contractId(3);
const TOKEN = contractId(4);
const ADMIN = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 5));
const DATA_ID = "ab".repeat(32);
const T = 1_771_761_600;

// Each value twice: as the client types it, and as the contract's spec does.
const XLM: [Asset, Native] = [otherAsset("XLM"), { tag: "Other", values: ["XLM"] }];
const USTRY: [Asset, Native] = [stellarAsset(TOKEN), { tag: "Stellar", values: [TOKEN] }];

const SOURCES: [Source, Native][] = [
  [
    { label: "reflector", feed: { type: "Sep40", oracle: ORACLE, asset: XLM[0] }, decimals: 14, maxAge: 0 },
    { label: "reflector", feed: { tag: "Sep40", values: [ORACLE, XLM[1]] }, decimals: 14, max_age: 0n },
  ],
  [
    { label: "chainlink", feed: { type: "Chainlink", proxy: PROXY, dataId: DATA_ID }, decimals: 18, maxAge: 3_600 },
    {
      label: "chainlink",
      feed: { tag: "Chainlink", values: [PROXY, Buffer.from(DATA_ID, "hex")] },
      decimals: 18,
      max_age: 3_600n,
    },
  ],
  [
    { label: "redstone", feed: { type: "RedStone", adapter: ADAPTER, feedId: "XLM" }, decimals: 8, maxAge: 0 },
    { label: "redstone", feed: { tag: "RedStone", values: [ADAPTER, "XLM"] }, decimals: 8, max_age: 0n },
  ],
];

const CONFIG: [Config, Native] = [
  {
    maxAge: 600,
    maxSpreadBps: 200,
    minQuorum: 2,
    outlierPolicy: OutlierPolicy.Refuse,
    maxJumpBps: 2_000,
    baselineMaxAge: 86_400,
  },
  {
    max_age: 600n,
    max_spread_bps: 200,
    min_quorum: 2,
    outlier_policy: 1,
    max_jump_bps: 2_000,
    baseline_max_age: 86_400n,
  },
];

const PRICE: [exported.PriceData, Native] = [
  { price: 10_600_000n, timestamp: T },
  { price: 10_600_000n, timestamp: BigInt(T) },
];

const READINGS: [exported.Reading, Native][] = [
  [
    { label: "reflector", price: 10_600_000n, timestamp: T, status: ReadStatus.Agrees, deviationBps: 0 },
    { label: "reflector", price: 10_600_000n, timestamp: BigInt(T), status: 0, deviation_bps: 0 },
  ],
  [
    { label: "thin_dex", price: 1_070_000_000n, timestamp: T - 30, status: ReadStatus.Outlier, deviationBps: 990_000 },
    { label: "thin_dex", price: 1_070_000_000n, timestamp: BigInt(T - 30), status: 4, deviation_bps: 990_000 },
  ],
];

const REPORT: [Report, Native] = [
  {
    asset: XLM[0],
    verdict: Verdict.BaselineJump,
    price: 0n,
    timestamp: T,
    sourcesUsed: 2,
    outliers: 1,
    baseline: 10_600_000n,
    readings: READINGS.map(([r]) => r),
  },
  {
    asset: XLM[1],
    verdict: 4,
    price: 0n,
    timestamp: BigInt(T),
    sources_used: 2,
    outliers: 1,
    baseline: 10_600_000n,
    readings: READINGS.map(([, r]) => r),
  },
];

const CHANGES: [Change, Native][] = [
  [
    { type: "Config", config: CONFIG[0] },
    { tag: "Config", values: [CONFIG[1]] },
  ],
  [
    { type: "Sources", asset: XLM[0], sources: SOURCES.map(([s]) => s) },
    { tag: "Sources", values: [XLM[1], SOURCES.map(([, s]) => s)] },
  ],
  [
    { type: "RemoveAsset", asset: USTRY[0] },
    { tag: "RemoveAsset", values: [USTRY[1]] },
  ],
  [
    { type: "Admin", admin: ADMIN },
    { tag: "Admin", values: [ADMIN] },
  ],
  [
    { type: "Timelock", seconds: 3_600 },
    { tag: "Timelock", values: [3_600n] },
  ],
];

const PENDING: [exported.Pending, Native] = [
  { change: CHANGES[4][0], eta: T + 86_400 },
  { change: CHANGES[4][1], eta: BigInt(T + 86_400) },
];

/** What each contract function returns, as the spec encodes it. */
const RETURNS: Record<string, unknown> = {
  base: XLM[1],
  assets: [XLM[1], USTRY[1]],
  decimals: 7,
  resolution: 300,
  lastprice: PRICE[1],
  check: REPORT[1],
  sources: SOURCES.map(([, s]) => s),
  config: CONFIG[1],
  baseline: PRICE[1],
  admin: ADMIN,
  timelock: 86_400n,
  pending: PENDING[1],
  checkpoint: PRICE[1],
  propose: BigInt(T + 86_400),
};

/** Answers each call as the contract would, and records what was sent. */
class Recorder extends ParallaxClient {
  calls: { method: string; args: xdr.ScVal[] }[] = [];

  constructor() {
    super(ORACLE, TESTNET);
  }

  private reply(method: string): unknown {
    const [output] = spec.getFunc(method).outputs;
    return output === undefined ? undefined : scValToNative(spec.nativeToScVal(RETURNS[method], output));
  }

  override async read(method: string, ...args: xdr.ScVal[]): Promise<unknown> {
    this.calls.push({ method, args });
    return this.reply(method);
  }

  override async write(_signer: Signer, method: string, ...args: xdr.ScVal[]) {
    this.calls.push({ method, args });
    return { hash: "", ledger: 0, result: this.reply(method) };
  }
}

const signer: Signer = {
  publicKey: ADMIN,
  signTransaction: () => Promise.reject(new Error("not used")),
};

interface Case {
  method: string;
  call: (c: Recorder) => Promise<unknown>;
  args: Native;
  result: unknown;
}

const result = async (p: Promise<{ result: unknown }>) => (await p).result;

const CASES: Case[] = [
  { method: "base", call: (c) => c.base(), args: {}, result: XLM[0] },
  { method: "assets", call: (c) => c.assets(), args: {}, result: [XLM[0], USTRY[0]] },
  { method: "decimals", call: (c) => c.decimals(), args: {}, result: 7 },
  { method: "resolution", call: (c) => c.resolution(), args: {}, result: 300 },
  { method: "lastprice", call: (c) => c.lastprice(XLM[0]), args: { asset: XLM[1] }, result: PRICE[0] },
  { method: "check", call: (c) => c.check(USTRY[0]), args: { asset: USTRY[1] }, result: REPORT[0] },
  {
    method: "sources",
    call: (c) => c.sources(XLM[0]),
    args: { asset: XLM[1] },
    result: SOURCES.map(([s]) => s),
  },
  { method: "config", call: (c) => c.config(), args: {}, result: CONFIG[0] },
  { method: "baseline", call: (c) => c.baseline(XLM[0]), args: { asset: XLM[1] }, result: PRICE[0] },
  { method: "admin", call: (c) => c.admin(), args: {}, result: ADMIN },
  { method: "timelock", call: (c) => c.timelock(), args: {}, result: 86_400 },
  { method: "pending", call: (c) => c.pending(), args: {}, result: PENDING[0] },
  {
    method: "checkpoint",
    call: (c) => result(c.checkpoint(signer, XLM[0])),
    args: { asset: XLM[1] },
    result: PRICE[0],
  },
  {
    method: "add_asset",
    call: (c) => result(c.addAsset(signer, USTRY[0], SOURCES.map(([s]) => s))),
    args: { asset: USTRY[1], sources: SOURCES.map(([, s]) => s) },
    result: undefined,
  },
  ...CHANGES.map(
    ([change, native]): Case => ({
      method: "propose",
      call: (c) => result(c.propose(signer, change)),
      args: { change: native },
      result: T + 86_400,
    }),
  ),
  { method: "execute", call: (c) => result(c.execute(signer)), args: {}, result: undefined },
  { method: "cancel", call: (c) => result(c.cancel(signer)), args: {}, result: undefined },
];

const name = (x: Entry) => String(x.name);
const entry = (n: string): Entry => spec.findEntry(n);

describe("the client and the compiled contract", () => {
  it.each(CASES.map((c, i) => [`${c.method} #${i}`, c] as const))("%s: same arguments, result decodes", async (_, c) => {
    const client = new Recorder();
    const got = await c.call(client);
    expect(client.calls.map((call) => call.method)).toEqual([c.method]);
    const sent = client.calls[0].args.map((a) => a.toXDR("base64"));
    const want = spec.funcArgsToScVals(c.method, c.args).map((a) => a.toXDR("base64"));
    expect(sent).toEqual(want);
    expect(got).toEqual(c.result);
  });

  it("calls every contract function a client needs", () => {
    const called = new Set(CASES.map((c) => c.method));
    const missing = spec
      .funcs()
      .map(name)
      .filter((f) => !called.has(f));
    // The constructor runs at deploy; `price` and `prices` serve SEP-40
    // callers that ask for history, which the client has no use for.
    expect(missing.sort()).toEqual(["__constructor", "price", "prices"]);
  });

  it("uses the contract's struct fields", () => {
    const fields = (n: string) => entry(n).udtStructV0.fields.map(name).sort();
    const keys = (o: Native) => Object.keys(o).sort();
    expect(keys(SOURCES[0][1])).toEqual(fields("Source"));
    expect(keys(CONFIG[1])).toEqual(fields("Config"));
    expect(keys(PRICE[1])).toEqual(fields("PriceData"));
    expect(keys(READINGS[0][1])).toEqual(fields("Reading"));
    expect(keys(REPORT[1])).toEqual(fields("Report"));
    expect(keys(PENDING[1])).toEqual(fields("Pending"));
  });

  it("numbers enums as the contract does", () => {
    const cases = (n: string) => entry(n).udtEnumV0.cases.map((c: Entry) => [name(c), c.value]);
    const members = (e: object) => Object.entries(e).filter(([, v]) => typeof v === "number");
    expect(members(Verdict)).toEqual(cases("Verdict"));
    expect(members(ReadStatus)).toEqual(cases("ReadStatus"));
    expect(members(OutlierPolicy)).toEqual(cases("OutlierPolicy"));
  });

  it("names every error code as the contract does", () => {
    const codes = Object.fromEntries(spec.errorCases().map((c: Entry) => [c.value, name(c)]));
    expect(PARALLAX_ERRORS).toEqual(codes);
  });

  it("decodes every event the contract publishes", () => {
    const events = spec.entries.filter((e: Entry) => e.type === "scSpecEntryEventV0").map((e: Entry) => e.eventV0);
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      // One sample value per parameter type, and what the client should make of it.
      const sample = (type: Entry): [unknown, unknown] => {
        switch (type.type) {
          case "scSpecTypeU32":
            return [7, 7];
          case "scSpecTypeU64":
            return [9n, 9];
          case "scSpecTypeI128":
            return [11n, 11n];
          case "scSpecTypeSymbol":
            return ["thin_dex", "thin_dex"];
          case "scSpecTypeUdt":
            if (String(type.udt.name) === "Asset") return [XLM[1], XLM[0]];
            if (String(type.udt.name) === "Verdict") return [3, Verdict.Disagreement];
        }
        throw new Error(`${name(event)}: no sample for ${JSON.stringify(type)}`);
      };
      const topics = event.prefixTopics.map((t: Entry) => xdr.ScVal.scvSymbol(String(t)));
      const data: [string, xdr.ScVal][] = [];
      const want: Record<string, unknown> = {};
      for (const param of event.params) {
        const [native, decoded] = sample(param.type);
        const value = spec.nativeToScVal(native, param.type);
        if (param.location.name === "scSpecEventParamLocationTopicList") topics.push(value);
        else data.push([name(param), value]);
        want[name(param).replace(/_(\w)/g, (_: string, c: string) => c.toUpperCase())] = decoded;
      }
      expect(event.dataFormat.name, name(event)).toBe("scSpecEventDataFormatMap");
      const value = xdr.ScVal.scvMap(
        data
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })),
      );
      const got = decodeEvent(topics, value);
      expect(got, name(event)).not.toBeNull();
      expect(got, name(event)).toMatchObject(want);
    }
  });
});

describe("the client's public API", () => {
  it("exports these names", () => {
    expect(Object.keys(exported).sort()).toMatchSnapshot();
  });
});
