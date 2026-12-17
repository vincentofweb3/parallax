/**
 * The data behind the Live feeds page.
 *
 * Live mode reads the deployed Parallax on testnet: every asset's `check()`
 * report (each source's price, age, distance from the median and status),
 * its baseline, the guard settings and any pending change.
 *
 * Demo mode runs when nothing is deployed yet, or the RPC can't be reached.
 * It generates readings in the browser and judges them with the same guard
 * logic as the contract (guard.ts is a line-for-line port), and every
 * screen that shows it says so.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import {
  type Asset,
  type Config,
  DEFAULT_CONFIG,
  type ParallaxEventRecord,
  type Pending,
  type PriceData,
  type RawReading,
  ReadStatus,
  type SimReport,
  Verdict,
  evaluate,
  fetchEvents,
  otherAsset,
  stellarAsset,
  toScaled,
} from "@parallax-oracle/client";

import { useInterval } from "./hooks";
import { deployment, keeperUrl, liveParallax } from "./network";

export const PARALLAX_DECIMALS = 7;

export const SOURCE_NAMES: Record<string, string> = {
  reflector: "Reflector",
  redstone: "RedStone",
  chainlink: "Chainlink",
  thin_dex: "thin_dex",
  feed_b: "feed_b",
  feed_c: "feed_c",
};

export const sourceName = (label: string) => SOURCE_NAMES[label] ?? label;

/** One guarded asset and the latest judgement of its sources. */
export interface AssetView {
  key: string;
  asset: Asset;
  symbol: string;
  /** Token contract when the asset is keyed by address (Blend style). */
  address: string | null;
  /** The guard's own report: verdict, price and one reading per source. */
  report: SimReport;
  /** The same readings as raw inputs, for in-page "what if" simulations. */
  raw: RawReading[];
  baseline: PriceData | null;
}

export interface FeedState {
  mode: "live" | "demo";
  /** Why the page is in demo mode, when it is. */
  demoReason: "not-deployed" | "unreachable" | null;
  loading: boolean;
  error: string | null;
  ledger: number | null;
  /** Unix seconds of the last successful read. */
  updatedAt: number | null;
  config: Config;
  timelock: number;
  pending: Pending | null;
  admin: string | null;
  assets: AssetView[];
}

const LIVE_POLL_MS = 15_000;
const DEMO_POLL_MS = 3_000;

// ---------------------------------------------------------------- demo data

interface DemoAsset {
  symbol: string;
  base: number;
  sources: string[];
}

/** Mock prices for demo mode only. They are not market data. */
export const DEMO_ASSETS: DemoAsset[] = [
  { symbol: "XLM", base: 0.1742, sources: ["reflector", "redstone"] },
  { symbol: "BTC", base: 94_210, sources: ["reflector", "redstone", "chainlink"] },
  { symbol: "ETH", base: 3_412.5, sources: ["reflector", "redstone"] },
];

const DEMO_TIMELOCK = 86_400;

function demoReadings(a: DemoAsset, index: number, now: number): RawReading[] {
  return a.sources.map((label, k) => {
    const wobble = Math.sin(now / (37 + k * 11) + index + k) * 0.0006;
    const price = toScaled((a.base * (1 + wobble)).toFixed(PARALLAX_DECIMALS), PARALLAX_DECIMALS);
    // Each source updates on its own rhythm, all well inside the 10-minute limit.
    const cycle = [300, 60, 600][k] ?? 300;
    const age = (now + index * 17 + k * 41) % Math.min(cycle, DEFAULT_CONFIG.maxAge - 30);
    return { label, price, timestamp: now - age };
  });
}

function demoState(now: number, reason: FeedState["demoReason"]): FeedState {
  const assets = DEMO_ASSETS.map((a, i): AssetView => {
    const raw = demoReadings(a, i, now);
    const baseline = { price: toScaled(a.base.toFixed(PARALLAX_DECIMALS), PARALLAX_DECIMALS), timestamp: now - 3_600 };
    return {
      key: `Other:${a.symbol}`,
      asset: otherAsset(a.symbol),
      symbol: a.symbol,
      address: null,
      report: evaluate(raw, DEFAULT_CONFIG, now, baseline),
      raw,
      baseline,
    };
  });
  return {
    mode: "demo",
    demoReason: reason,
    loading: false,
    error: null,
    ledger: null,
    updatedAt: now,
    config: DEFAULT_CONFIG,
    timelock: DEMO_TIMELOCK,
    pending: null,
    admin: null,
    assets,
  };
}

// ---------------------------------------------------------------- live data

function assetFor(entry: { symbol: string; address: string | null }): Asset {
  return entry.address ? stellarAsset(entry.address) : otherAsset(entry.symbol);
}

async function readLive(): Promise<FeedState> {
  if (!liveParallax || !deployment) throw new Error("not deployed");
  const px = liveParallax;
  const [config, timelock, pending, admin, latest] = await Promise.all([
    px.config(),
    px.timelock(),
    px.pending(),
    px.admin(),
    px.server.getLatestLedger(),
  ]);
  const entries = deployment.live.assets.map((a) => ({ symbol: a.symbol, address: a.address ?? null }));
  const assets = await Promise.all(
    entries.map(async (entry): Promise<AssetView> => {
      const asset = assetFor(entry);
      const [report, baseline, sources] = await Promise.all([px.check(asset), px.baseline(asset), px.sources(asset)]);
      const raw: RawReading[] = report.readings.map((r) => ({
        label: r.label,
        price: r.status === ReadStatus.Unavailable ? null : r.price,
        timestamp: r.timestamp,
        maxAge: sources.find((s) => s.label === r.label)?.maxAge ?? 0,
      }));
      const freshMedian = report.price;
      return {
        key: entry.address ? `Stellar:${entry.address}` : `Other:${entry.symbol}`,
        asset,
        symbol: entry.symbol,
        address: entry.address,
        report: { ...report, freshMedian, readings: report.readings },
        raw,
        baseline,
      };
    }),
  );
  return {
    mode: "live",
    demoReason: null,
    loading: false,
    error: null,
    ledger: latest.sequence,
    updatedAt: Math.floor(Date.now() / 1000),
    config,
    timelock,
    pending,
    admin,
    assets,
  };
}

/** Poll the guard: live when deployed and reachable, otherwise demo. */
export function useFeeds(): { state: FeedState; refresh: () => void } {
  const deployed = Boolean(liveParallax);
  const [state, setState] = useState<FeedState>(() =>
    deployed
      ? { ...demoState(Math.floor(Date.now() / 1000), null), mode: "live", loading: true, assets: [] }
      : demoState(Math.floor(Date.now() / 1000), "not-deployed"),
  );
  const failures = useRef(0);

  const load = useCallback(async () => {
    const now = Math.floor(Date.now() / 1000);
    if (!deployed) {
      setState(demoState(now, "not-deployed"));
      return;
    }
    try {
      const live = await readLive();
      failures.current = 0;
      setState(live);
    } catch (e) {
      failures.current++;
      const error = e instanceof Error ? e.message : String(e);
      // Keep showing the last good live read for a while; after repeated
      // failures, fall back to the labelled demo so the page still works.
      setState((prev) =>
        prev.mode === "live" && prev.assets.length > 0 && failures.current < 3
          ? { ...prev, error }
          : { ...demoState(now, "unreachable"), error },
      );
    }
  }, [deployed]);

  useEffect(() => {
    void load();
  }, [load]);
  useInterval(() => void load(), state.mode === "live" ? LIVE_POLL_MS : DEMO_POLL_MS);

  return { state, refresh: () => void load() };
}

// ------------------------------------------------------------------ events

export interface EventRow {
  id: string;
  time: string;
  asset: string;
  check: string;
  detail: string;
  txHash: string | null;
  simulated: boolean;
}

const VERDICT_CHECK: Record<number, string> = {
  [Verdict.UnknownAsset]: "Unknown asset",
  [Verdict.NoQuorum]: "Quorum",
  [Verdict.Disagreement]: "Spread",
  [Verdict.BaselineJump]: "Baseline",
  [Verdict.NoBaseline]: "No baseline",
};

function assetText(asset: Asset): string {
  if (asset.type === "Other") return asset.symbol;
  const match = deployment?.live.assets.find((a) => a.address === asset.address);
  return match ? `${match.symbol} (token)` : `${asset.address.slice(0, 4)}…${asset.address.slice(-4)}`;
}

export function eventRow(record: ParallaxEventRecord): EventRow | null {
  const e = record.event;
  const time = new Date(record.closedAt).toISOString().slice(11, 19);
  const base = { id: record.id, time, txHash: record.txHash, simulated: false };
  switch (e.kind) {
    case "refused":
      return {
        ...base,
        asset: assetText(e.asset),
        check: VERDICT_CHECK[e.verdict] ?? "Refused",
        detail: `No price given · ${e.fresh} fresh source${e.fresh === 1 ? "" : "s"}`,
      };
    case "outlier":
      return {
        ...base,
        asset: assetText(e.asset),
        check: "Outlier dropped",
        detail: `${sourceName(e.label)} was ${(e.deviationBps / 100).toFixed(2)}% from the median`,
      };
    default:
      return null;
  }
}

/** Refusals and dropped outliers from the keeper (if set) or straight from RPC. */
export function useEvents(enabled: boolean): { rows: EventRow[]; source: "keeper" | "rpc" | null; error: string | null } {
  const [rows, setRows] = useState<EventRow[]>([]);
  const [source, setSource] = useState<"keeper" | "rpc" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!enabled || !liveParallax || !deployment) return;
    try {
      if (keeperUrl) {
        const res = await fetch(`${keeperUrl.replace(/\/$/, "")}/events?limit=100&contract=${deployment.live.parallax}`);
        if (res.ok) {
          const body = (await res.json()) as { events: ParallaxEventRecord[] };
          setRows(
            body.events
              .map(eventRow)
              .filter((r): r is EventRow => r !== null)
              .slice(0, 25),
          );
          setSource("keeper");
          setError(null);
          return;
        }
      }
      const page = await fetchEvents(liveParallax.server, [deployment.live.parallax], { limit: 200 });
      setRows(
        page.records
          .map(eventRow)
          .filter((r): r is EventRow => r !== null)
          .reverse()
          .slice(0, 25),
      );
      setSource("rpc");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [enabled]);

  useEffect(() => {
    void load();
  }, [load]);
  useInterval(() => void load(), enabled ? 60_000 : null);

  return { rows, source, error };
}
