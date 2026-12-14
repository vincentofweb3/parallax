/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Stellar RPC endpoint. Defaults to the public testnet RPC. */
  readonly VITE_STELLAR_RPC_URL?: string;
  /** Base URL of a running keeper service, for refusal history beyond RPC's window. */
  readonly VITE_KEEPER_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
