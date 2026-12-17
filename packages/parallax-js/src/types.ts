/**
 * TypeScript mirrors of the Parallax contract's types.
 *
 * Prices are `bigint`s scaled by `10 ** decimals`, exactly as the contract
 * returns them. Timestamps are Unix seconds as `number`.
 */

/** SEP-40 asset: a Stellar token by contract address, or a ticker. */
export type Asset = { type: "Stellar"; address: string } | { type: "Other"; symbol: string };

export const stellarAsset = (address: string): Asset => ({ type: "Stellar", address });
export const otherAsset = (symbol: string): Asset => ({ type: "Other", symbol });

export function assetKey(asset: Asset): string {
  return asset.type === "Stellar" ? `Stellar:${asset.address}` : `Other:${asset.symbol}`;
}

export function assetLabel(asset: Asset): string {
  return asset.type === "Stellar" ? `${asset.address.slice(0, 4)}…${asset.address.slice(-4)}` : asset.symbol;
}

export interface PriceData {
  price: bigint;
  timestamp: number;
}

/** Where a source's price comes from. */
export type Feed =
  | { type: "Sep40"; oracle: string; asset: Asset }
  | { type: "Chainlink"; proxy: string; dataId: string /* 64 hex chars */ }
  | { type: "RedStone"; adapter: string; feedId: string };

export interface Source {
  label: string;
  feed: Feed;
  decimals: number;
  /**
   * Longest this source may go without an update, in seconds, or 0 to use
   * the guard's `maxAge`. Heartbeat-based push oracles need their heartbeat
   * here. At most 24 hours, the oldest price a Blend pool accepts.
   */
  maxAge: number;
}

export enum OutlierPolicy {
  Drop = 0,
  Refuse = 1,
}

export interface Config {
  maxAge: number;
  maxSpreadBps: number;
  minQuorum: number;
  outlierPolicy: OutlierPolicy;
  maxJumpBps: number;
  baselineMaxAge: number;
}

export enum ReadStatus {
  Agrees = 0,
  Stale = 1,
  Unavailable = 2,
  Invalid = 3,
  Outlier = 4,
}

export enum Verdict {
  Accepted = 0,
  UnknownAsset = 1,
  NoQuorum = 2,
  Disagreement = 3,
  BaselineJump = 4,
  NoBaseline = 5,
}

export interface Reading {
  label: string;
  price: bigint;
  timestamp: number;
  status: ReadStatus;
  deviationBps: number;
}

export interface Report {
  asset: Asset;
  verdict: Verdict;
  price: bigint;
  timestamp: number;
  sourcesUsed: number;
  outliers: number;
  baseline: bigint;
  readings: Reading[];
}

export type Change =
  | { type: "Config"; config: Config }
  | { type: "Sources"; asset: Asset; sources: Source[] }
  | { type: "RemoveAsset"; asset: Asset }
  | { type: "Admin"; admin: string }
  | { type: "Timelock"; seconds: number };

export interface Pending {
  change: Change;
  eta: number;
}

/** Contract error codes, as `Error` in the contract. */
export const PARALLAX_ERRORS: Record<number, string> = {
  1: "NotInitialized",
  2: "InvalidConfig",
  3: "InvalidSources",
  4: "AssetExists",
  5: "UnknownAsset",
  6: "ChangePending",
  7: "NothingPending",
  8: "TooEarly",
  9: "PriceUnavailable",
  10: "BaselineTooRecent",
  11: "InvalidParams",
  12: "TooManyAssets",
  13: "NotUnanimous",
};

/** Plain-language description of each verdict, for UIs and logs. */
export const VERDICT_TEXT: Record<Verdict, string> = {
  [Verdict.Accepted]: "Accepted: enough fresh sources agree",
  [Verdict.UnknownAsset]: "Refused: this asset is not configured",
  [Verdict.NoQuorum]: "Refused: too few fresh sources",
  [Verdict.Disagreement]: "Refused: the sources disagree",
  [Verdict.BaselineJump]: "Refused: the price jumped too far from its baseline",
  [Verdict.NoBaseline]: "Refused: the sources disagree and no baseline is stored to settle it",
};

export const STATUS_TEXT: Record<ReadStatus, string> = {
  [ReadStatus.Agrees]: "agrees",
  [ReadStatus.Stale]: "stale",
  [ReadStatus.Unavailable]: "unavailable",
  [ReadStatus.Invalid]: "invalid",
  [ReadStatus.Outlier]: "outlier",
};

/** Format a scaled price as a decimal string without losing precision. */
export function formatPrice(price: bigint, decimals: number, maxFraction = 6): string {
  const negative = price < 0n;
  const abs = negative ? -price : price;
  const scale = 10n ** BigInt(decimals);
  const whole = abs / scale;
  let fraction = (abs % scale).toString().padStart(decimals, "0").slice(0, maxFraction);
  fraction = fraction.replace(/0+$/, "");
  const wholeText = whole.toLocaleString("en-US");
  return `${negative ? "-" : ""}${wholeText}${fraction ? "." + fraction : ""}`;
}

/** Convert a scaled price to a JS number (for charts; may lose precision). */
export function priceToNumber(price: bigint, decimals: number): number {
  return Number(price) / 10 ** decimals;
}
