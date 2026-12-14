/**
 * Where the app reads from. When `deployments/testnet.json` exists (the
 * deploy script writes it), the app reads the deployed contracts on
 * testnet. Without it, pages fall back to clearly labelled simulations that
 * run the same guard logic in the browser.
 */

import { type Deployment, type NetworkOptions, MiniLendClient, ParallaxClient, TESTNET } from "@parallax-oracle/client";

// Optional at build time: an empty match just means "not deployed yet".
const files = import.meta.glob<Deployment>("../../../deployments/testnet.json", { eager: true, import: "default" });

export const deployment: Deployment | null = Object.values(files)[0] ?? null;

export const network: NetworkOptions = {
  ...TESTNET,
  rpcUrl: import.meta.env.VITE_STELLAR_RPC_URL || TESTNET.rpcUrl,
};

export const keeperUrl: string | null = import.meta.env.VITE_KEEPER_URL || null;

export const liveParallax = deployment ? new ParallaxClient(deployment.live.parallax, network) : null;
export const replayParallax = deployment?.replay ? new ParallaxClient(deployment.replay.parallax, network) : null;
export const naivePool = deployment?.replay ? new MiniLendClient(deployment.replay.naivePool, network) : null;
export const guardedPool = deployment?.replay ? new MiniLendClient(deployment.replay.guardedPool, network) : null;

const EXPLORER = "https://stellar.expert/explorer/testnet";

export const explorer = {
  tx: (hash: string) => `${EXPLORER}/tx/${hash}`,
  contract: (id: string) => `${EXPLORER}/contract/${id}`,
  account: (id: string) => `${EXPLORER}/account/${id}`,
};

/** `CABC…WXYZ` style shortening for addresses and hashes. */
export function short(id: string, head = 4, tail = 4): string {
  return id.length <= head + tail + 1 ? id : `${id.slice(0, head)}…${id.slice(-tail)}`;
}

export const REPO_URL = "https://github.com/vincentofweb3/parallax";
