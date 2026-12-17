/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Stellar RPC endpoint. Defaults to the public testnet RPC. */
  readonly VITE_STELLAR_RPC_URL?: string;
  /** Mainnet RPC for "Check a pool". Defaults to a public one. */
  readonly VITE_STELLAR_MAINNET_RPC_URL?: string;
  /** Base URL of a running keeper service, for refusal history beyond RPC's window. */
  readonly VITE_KEEPER_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
