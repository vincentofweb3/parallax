/**
 * Read Parallax's events from Stellar RPC: refusals, dropped outliers,
 * baselines, new assets and timelocked changes.
 *
 * Stellar RPC keeps about seven days of events, so this is for recent
 * history. The keeper service stores what it sees for longer.
 */

import { rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

import { nativeToAsset } from "./scval.js";
import type { Asset } from "./types.js";
import { Verdict } from "./types.js";

export type ParallaxEvent =
  | { kind: "refused"; asset: Asset; verdict: Verdict; fresh: number }
  | { kind: "outlier"; asset: Asset; label: string; deviationBps: number }
  | { kind: "baseline"; asset: Asset; price: bigint }
  | { kind: "asset_added"; asset: Asset; sources: number }
  | { kind: "proposed"; eta: number }
  | { kind: "executed"; at: number }
  | { kind: "cancelled"; at: number };

export interface ParallaxEventRecord {
  id: string;
  ledger: number;
  closedAt: string;
  txHash: string;
  contractId: string;
  event: ParallaxEvent;
}

/** Decode one raw contract event, or `null` if it is not a Parallax event. */
export function decodeEvent(topics: xdr.ScVal[], value: xdr.ScVal): ParallaxEvent | null {
  if (topics.length === 0) return null;
  const name = scValToNative(topics[0]);
  const data = scValToNative(value) as Record<string, unknown>;
  const asset = () => nativeToAsset(scValToNative(topics[1]));
  switch (name) {
    case "refused":
      return { kind: "refused", asset: asset(), verdict: Number(data.verdict) as Verdict, fresh: Number(data.fresh) };
    case "outlier":
      return {
        kind: "outlier",
        asset: asset(),
        label: String(data.label),
        deviationBps: Number(data.deviation_bps),
      };
    case "baseline":
      return { kind: "baseline", asset: asset(), price: BigInt(data.price as bigint) };
    case "asset_added":
      return { kind: "asset_added", asset: asset(), sources: Number(data.sources) };
    case "proposed":
      return { kind: "proposed", eta: Number(data.eta) };
    case "executed":
      return { kind: "executed", at: Number(data.at) };
    case "cancelled":
      return { kind: "cancelled", at: Number(data.at) };
    default:
      return null;
  }
}

export interface FetchEventsOptions {
  /** First ledger to read from. Defaults to about one day back. */
  startLedger?: number;
  /** Resume after a previous page. */
  cursor?: string;
  limit?: number;
}

export interface EventsPage {
  records: ParallaxEventRecord[];
  cursor: string;
  latestLedger: number;
}

/** About one day of ledgers at five-second closes. */
const DAY_LEDGERS = 17_280;

export async function fetchEvents(
  server: rpc.Server,
  contractIds: string[],
  opts: FetchEventsOptions = {},
): Promise<EventsPage> {
  const filters = [{ type: "contract" as const, contractIds }];
  const limit = opts.limit ?? 200;
  let request: rpc.Server.GetEventsRequest;
  if (opts.cursor) {
    request = { filters, cursor: opts.cursor, limit };
  } else {
    const latest = (await server.getLatestLedger()).sequence;
    const start = opts.startLedger ?? Math.max(1, latest - DAY_LEDGERS);
    request = { filters, startLedger: start, limit };
  }
  const res = await server.getEvents(request);
  const records: ParallaxEventRecord[] = [];
  for (const e of res.events) {
    const event = decodeEvent(e.topic, e.value);
    if (!event) continue;
    records.push({
      id: e.id,
      ledger: e.ledger,
      closedAt: e.ledgerClosedAt,
      txHash: e.txHash,
      contractId: e.contractId?.toString() ?? "",
      event,
    });
  }
  return { records, cursor: res.cursor, latestLedger: res.latestLedger };
}
