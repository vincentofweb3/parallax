/**
 * A read-only status API for the keeper.
 *
 *   GET /health        -> { ok, lastRun }
 *   GET /status        -> every guarded asset's latest verdict and baseline
 *   GET /events?limit= -> recent Parallax events (newest first)
 */

import { createServer, type Server } from "node:http";

import type { Keeper } from "./keeper.js";
import { type EventStore, toJson } from "./store.js";

export function startServer(port: number, keeper: Keeper, store: EventStore, state: { lastRun?: string }): Server {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (code: number, body: unknown) => {
      res.writeHead(code, {
        "content-type": "application/json; charset=utf-8",
        "access-control-allow-origin": "*",
        "cache-control": "no-store",
      });
      res.end(toJson(body));
    };
    if (req.method !== "GET") return send(405, { error: "read-only" });
    switch (url.pathname) {
      case "/health":
        return send(200, { ok: true, lastRun: state.lastRun ?? null });
      case "/status":
        return send(200, { lastRun: state.lastRun ?? null, assets: [...keeper.status.values()] });
      case "/events": {
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 100)));
        return send(200, { events: store.latest(limit, url.searchParams.get("contract") ?? undefined) });
      }
      default:
        return send(404, { error: "not found" });
    }
  });
  server.listen(port);
  return server;
}
