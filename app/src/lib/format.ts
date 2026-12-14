import { formatPrice } from "@parallax-oracle/client";

import { PARALLAX_DECIMALS } from "./feeds";

/** Dollar price with sensible precision for its size. */
export function usd(price: bigint, decimals = PARALLAX_DECIMALS): string {
  const n = Number(price) / 10 ** decimals;
  const fraction = n >= 1000 ? 2 : n >= 1 ? 4 : 5;
  return "$" + formatPrice(price, decimals, fraction);
}

/** "42s", "3m 05s", "2h 10m". */
export function age(seconds: number): string {
  if (seconds < 0) return "in future";
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ${String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")}m`;
  return `${Math.floor(seconds / 86_400)}d`;
}

/** Basis points as a percent: 200 -> "2%", 4 -> "0.04%". */
export function pct(bps: number, digits?: number): string {
  const value = bps / 100;
  const d = digits ?? (Number.isInteger(value) ? 0 : 2);
  return `${value.toFixed(d)}%`;
}

/** Seconds as the largest round unit: 600 -> "10 min", 86400 -> "24 h". */
export function duration(seconds: number): string {
  if (seconds % 86_400 === 0 && seconds >= 172_800) return `${seconds / 86_400} days`;
  if (seconds % 3600 === 0) return `${seconds / 3600} h`;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}

export const number = (n: number | bigint) => n.toLocaleString("en-US");
