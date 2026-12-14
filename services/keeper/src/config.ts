/**
 * Keeper settings, read from the environment (see .env.example).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Deployment, NetworkOptions } from "@parallax-oracle/client";
import { TESTNET } from "@parallax-oracle/client";

export interface KeeperConfig {
  network: NetworkOptions;
  /** Parallax contracts to keep, by name. */
  contracts: { name: string; id: string }[];
  /** Secret key that pays for checkpoints. Optional: without it the keeper only watches. */
  secret?: string;
  /** On testnet, create and fund a throwaway key with Friendbot when no secret is given. */
  friendbot: boolean;
  intervalSeconds: number;
  port: number;
  dataDir: string;
  once: boolean;
}

export function loadDeployment(path: string): Deployment {
  return JSON.parse(readFileSync(path, "utf8")) as Deployment;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv): KeeperConfig {
  const root = resolve(import.meta.dirname, "../../..");
  const deploymentPath = env.PARALLAX_DEPLOYMENT ?? resolve(root, "deployments/testnet.json");
  const contracts: { name: string; id: string }[] = [];

  if (env.PARALLAX_CONTRACTS) {
    for (const [i, id] of env.PARALLAX_CONTRACTS.split(",").map((s) => s.trim()).filter(Boolean).entries()) {
      contracts.push({ name: `parallax-${i + 1}`, id });
    }
  } else {
    const d = loadDeployment(deploymentPath);
    if (d.live?.parallax) contracts.push({ name: "live", id: d.live.parallax });
    if (d.replay && d.replay.parallax) contracts.push({ name: "replay", id: d.replay.parallax });
  }
  if (contracts.length === 0) throw new Error("no Parallax contracts to keep: deploy first or set PARALLAX_CONTRACTS");

  const network: NetworkOptions = {
    rpcUrl: env.STELLAR_RPC_URL ?? TESTNET.rpcUrl,
    networkPassphrase: env.STELLAR_NETWORK_PASSPHRASE ?? TESTNET.networkPassphrase,
    allowHttp: (env.STELLAR_RPC_URL ?? "").startsWith("http://"),
  };

  return {
    network,
    contracts,
    secret: env.KEEPER_SECRET || undefined,
    friendbot: env.KEEPER_FRIENDBOT === "1" && network.networkPassphrase === TESTNET.networkPassphrase,
    intervalSeconds: Number(env.KEEPER_INTERVAL ?? 300),
    port: Number(env.PORT ?? 8787),
    dataDir: env.KEEPER_DATA_DIR ?? resolve(root, "services/keeper/data"),
    once: argv.includes("--once"),
  };
}
