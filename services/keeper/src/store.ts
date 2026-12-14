/**
 * A small append-only event store on disk: one JSON line per event, plus
 * the RPC cursor so a restart carries on where it stopped.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ParallaxEventRecord } from "@parallax-oracle/client";

/** JSON with bigints written as strings. */
export const toJson = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

export class EventStore {
  private readonly eventsPath: string;
  private readonly cursorPath: string;
  private readonly seen = new Set<string>();
  private recent: ParallaxEventRecord[] = [];

  constructor(
    dir: string,
    private readonly keep = 1000,
  ) {
    mkdirSync(dir, { recursive: true });
    this.eventsPath = join(dir, "events.jsonl");
    this.cursorPath = join(dir, "cursor.json");
    if (existsSync(this.eventsPath)) {
      const lines = readFileSync(this.eventsPath, "utf8").split("\n").filter(Boolean);
      for (const line of lines.slice(-this.keep)) {
        const r = JSON.parse(line) as ParallaxEventRecord;
        this.seen.add(r.id);
        this.recent.push(r);
      }
    }
  }

  get cursor(): { cursor?: string; ledger?: number } {
    if (!existsSync(this.cursorPath)) return {};
    return JSON.parse(readFileSync(this.cursorPath, "utf8")) as { cursor?: string; ledger?: number };
  }

  set cursor(value: { cursor?: string; ledger?: number }) {
    writeFileSync(this.cursorPath, JSON.stringify(value));
  }

  /** Add records not seen before. Returns how many were new. */
  add(records: ParallaxEventRecord[]): number {
    let added = 0;
    for (const r of records) {
      if (this.seen.has(r.id)) continue;
      this.seen.add(r.id);
      this.recent.push(r);
      appendFileSync(this.eventsPath, toJson(r) + "\n");
      added++;
    }
    if (this.recent.length > this.keep) this.recent = this.recent.slice(-this.keep);
    return added;
  }

  latest(limit = 100, contractId?: string): ParallaxEventRecord[] {
    const list = contractId ? this.recent.filter((r) => r.contractId === contractId) : this.recent;
    return list.slice(-limit).reverse();
  }
}
