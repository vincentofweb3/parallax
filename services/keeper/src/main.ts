#!/usr/bin/env node
/**
 * Parallax keeper.
 *
 *   npm run keeper            # run forever: checkpoint, index events, serve /status
 *   npm run once -w services/keeper   # one pass, then exit (used by the scheduled workflow)
 */

import { Keypair } from "@stellar/stellar-sdk";
import { ParallaxClient, type Signer, fetchEvents, keypairSigner } from "@parallax-oracle/client";

import { readConfig } from "./config.js";
import { Keeper } from "./keeper.js";
import { startServer } from "./server.js";
import { EventStore } from "./store.js";

const stamp = () => new Date().toISOString();
const log = {
  info: (m: string) => console.log(`${stamp()} ${m}`),
  warn: (m: string) => console.warn(`${stamp()} ! ${m}`),
};

async function friendbotSigner(): Promise<Signer> {
  const kp = Keypair.random();
  const res = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!res.ok) throw new Error(`Friendbot refused: HTTP ${res.status}`);
  log.info(`using a fresh Friendbot-funded keeper account ${kp.publicKey()}`);
  return keypairSigner(kp.secret());
}

async function main() {
  const cfg = readConfig();
  const signer = cfg.secret ? keypairSigner(cfg.secret) : cfg.friendbot ? await friendbotSigner() : undefined;
  if (!signer) log.warn("no KEEPER_SECRET: watching only, no checkpoints will be sent");

  const targets = cfg.contracts.map((c) => ({ name: c.name, client: new ParallaxClient(c.id, cfg.network) }));
  const keeper = new Keeper(targets, signer, log);
  const store = new EventStore(cfg.dataDir);
  const state: { lastRun?: string } = {};

  const indexEvents = async () => {
    try {
      const saved = store.cursor;
      const page = await fetchEvents(targets[0].client.server, cfg.contracts.map((c) => c.id), {
        cursor: saved.cursor,
      });
      const added = store.add(page.records);
      store.cursor = { cursor: page.cursor, ledger: page.latestLedger };
      if (added) log.info(`indexed ${added} new event(s)`);
    } catch (e) {
      // An expired cursor (RPC keeps ~7 days) restarts from the last day.
      log.warn(`event indexing: ${(e as Error).message}`);
      store.cursor = {};
    }
  };

  const pass = async () => {
    await keeper.runOnce();
    await indexEvents();
    state.lastRun = stamp();
  };

  await pass();
  if (cfg.once) {
    for (const s of keeper.status.values()) {
      log.info(`${s.contract} ${s.label}: ${s.verdictText}; price ${s.price}; baseline ${s.baseline ?? "none"}`);
    }
    return;
  }

  startServer(cfg.port, keeper, store, state);
  log.info(`status API on http://localhost:${cfg.port}/status, passes every ${cfg.intervalSeconds}s`);
  setInterval(() => void pass().catch((e) => log.warn(`pass failed: ${(e as Error).message}`)), cfg.intervalSeconds * 1000);
}

main().catch((e) => {
  log.warn((e as Error).message);
  process.exit(1);
});
