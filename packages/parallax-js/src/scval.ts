/**
 * Encoding and decoding between the TypeScript types and Soroban `ScVal`s.
 *
 * Soroban `#[contracttype]` encoding rules used here:
 * - an enum variant with fields is a vector: `[Symbol(name), ...fields]`;
 * - a struct is a map keyed by field-name symbols, sorted by key;
 * - an enum with integer discriminants (`#[repr(u32)]`) is a `u32`.
 */

import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";

import {
  type Asset,
  type Change,
  type Config,
  type Feed,
  type Pending,
  type PriceData,
  type Reading,
  type Report,
  type Source,
  OutlierPolicy,
  ReadStatus,
  Verdict,
} from "./types.js";

const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const u32 = (n: number) => xdr.ScVal.scvU32(n);
const u64 = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });

/** Build a struct `ScVal` from `[fieldName, value]` pairs (sorted here). */
function struct(fields: [string, xdr.ScVal][]): xdr.ScVal {
  const sorted = [...fields].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return xdr.ScVal.scvMap(sorted.map(([key, val]) => new xdr.ScMapEntry({ key: sym(key), val })));
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/, "");
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error(`expected 32 bytes as 64 hex characters, got "${hex}"`);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------
// Encode
// ---------------------------------------------------------------------------

export function assetToScVal(asset: Asset): xdr.ScVal {
  return asset.type === "Stellar"
    ? xdr.ScVal.scvVec([sym("Stellar"), new Address(asset.address).toScVal()])
    : xdr.ScVal.scvVec([sym("Other"), sym(asset.symbol)]);
}

export function feedToScVal(feed: Feed): xdr.ScVal {
  switch (feed.type) {
    case "Sep40":
      return xdr.ScVal.scvVec([sym("Sep40"), new Address(feed.oracle).toScVal(), assetToScVal(feed.asset)]);
    case "Chainlink":
      return xdr.ScVal.scvVec([
        sym("Chainlink"),
        new Address(feed.proxy).toScVal(),
        xdr.ScVal.scvBytes(Buffer.from(hexToBytes(feed.dataId))),
      ]);
    case "RedStone":
      return xdr.ScVal.scvVec([sym("RedStone"), new Address(feed.adapter).toScVal(), xdr.ScVal.scvString(feed.feedId)]);
  }
}

export function sourceToScVal(source: Source): xdr.ScVal {
  return struct([
    ["label", sym(source.label)],
    ["feed", feedToScVal(source.feed)],
    ["decimals", u32(source.decimals)],
    ["max_age", u64(source.maxAge)],
  ]);
}

export function sourcesToScVal(sources: Source[]): xdr.ScVal {
  return xdr.ScVal.scvVec(sources.map(sourceToScVal));
}

export function configToScVal(config: Config): xdr.ScVal {
  return struct([
    ["max_age", u64(config.maxAge)],
    ["max_spread_bps", u32(config.maxSpreadBps)],
    ["min_quorum", u32(config.minQuorum)],
    ["outlier_policy", u32(config.outlierPolicy)],
    ["max_jump_bps", u32(config.maxJumpBps)],
    ["baseline_max_age", u64(config.baselineMaxAge)],
  ]);
}

export function changeToScVal(change: Change): xdr.ScVal {
  switch (change.type) {
    case "Config":
      return xdr.ScVal.scvVec([sym("Config"), configToScVal(change.config)]);
    case "Sources":
      return xdr.ScVal.scvVec([sym("Sources"), assetToScVal(change.asset), sourcesToScVal(change.sources)]);
    case "RemoveAsset":
      return xdr.ScVal.scvVec([sym("RemoveAsset"), assetToScVal(change.asset)]);
    case "Admin":
      return xdr.ScVal.scvVec([sym("Admin"), new Address(change.admin).toScVal()]);
    case "Timelock":
      return xdr.ScVal.scvVec([sym("Timelock"), u64(change.seconds)]);
  }
}

// ---------------------------------------------------------------------------
// Decode (from `scValToNative` output)
// ---------------------------------------------------------------------------

type Native = unknown;

function asArray(v: Native, what: string): Native[] {
  if (!Array.isArray(v)) throw new Error(`expected ${what} as a vector`);
  return v;
}

function asRecord(v: Native, what: string): Record<string, Native> {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error(`expected ${what} as a map`);
  return v as Record<string, Native>;
}

const num = (v: Native) => Number(v as number | bigint);
const big = (v: Native) => BigInt(v as number | bigint | string);

export function nativeToAsset(v: Native): Asset {
  const [tag, value] = asArray(v, "Asset");
  if (tag === "Stellar") return { type: "Stellar", address: String(value) };
  if (tag === "Other") return { type: "Other", symbol: String(value) };
  throw new Error(`unknown Asset variant ${String(tag)}`);
}

export function nativeToFeed(v: Native): Feed {
  const [tag, a, b] = asArray(v, "Feed");
  switch (tag) {
    case "Sep40":
      return { type: "Sep40", oracle: String(a), asset: nativeToAsset(b) };
    case "Chainlink":
      return { type: "Chainlink", proxy: String(a), dataId: bytesToHex(b as Uint8Array) };
    case "RedStone":
      return { type: "RedStone", adapter: String(a), feedId: String(b) };
    default:
      throw new Error(`unknown Feed variant ${String(tag)}`);
  }
}

export function nativeToSource(v: Native): Source {
  const r = asRecord(v, "Source");
  return { label: String(r.label), feed: nativeToFeed(r.feed), decimals: num(r.decimals), maxAge: num(r.max_age ?? 0) };
}

export function nativeToConfig(v: Native): Config {
  const r = asRecord(v, "Config");
  return {
    maxAge: num(r.max_age),
    maxSpreadBps: num(r.max_spread_bps),
    minQuorum: num(r.min_quorum),
    outlierPolicy: num(r.outlier_policy) as OutlierPolicy,
    maxJumpBps: num(r.max_jump_bps),
    baselineMaxAge: num(r.baseline_max_age),
  };
}

export function nativeToPriceData(v: Native): PriceData | null {
  if (v === null || v === undefined) return null;
  const r = asRecord(v, "PriceData");
  return { price: big(r.price), timestamp: num(r.timestamp) };
}

function nativeToReading(v: Native): Reading {
  const r = asRecord(v, "Reading");
  return {
    label: String(r.label),
    price: big(r.price),
    timestamp: num(r.timestamp),
    status: num(r.status) as ReadStatus,
    deviationBps: num(r.deviation_bps),
  };
}

export function nativeToReport(v: Native): Report {
  const r = asRecord(v, "Report");
  return {
    asset: nativeToAsset(r.asset),
    verdict: num(r.verdict) as Verdict,
    price: big(r.price),
    timestamp: num(r.timestamp),
    sourcesUsed: num(r.sources_used),
    outliers: num(r.outliers),
    baseline: big(r.baseline),
    readings: asArray(r.readings, "readings").map(nativeToReading),
  };
}

export function nativeToChange(v: Native): Change {
  const [tag, a, b] = asArray(v, "Change");
  switch (tag) {
    case "Config":
      return { type: "Config", config: nativeToConfig(a) };
    case "Sources":
      return { type: "Sources", asset: nativeToAsset(a), sources: asArray(b, "sources").map(nativeToSource) };
    case "RemoveAsset":
      return { type: "RemoveAsset", asset: nativeToAsset(a) };
    case "Admin":
      return { type: "Admin", admin: String(a) };
    case "Timelock":
      return { type: "Timelock", seconds: num(a) };
    default:
      throw new Error(`unknown Change variant ${String(tag)}`);
  }
}

export function nativeToPending(v: Native): Pending | null {
  if (v === null || v === undefined) return null;
  const r = asRecord(v, "Pending");
  return { change: nativeToChange(r.change), eta: num(r.eta) };
}

/** Decode any return value to plain JS. */
export function decode(val: xdr.ScVal): Native {
  return scValToNative(val);
}
