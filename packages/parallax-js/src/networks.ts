/**
 * Network settings and the published addresses of the oracles Parallax
 * reads. Oracle addresses come from each provider's own documentation (see
 * docs/oracles.md for sources); deployment addresses come from
 * `deployments/<network>.json`, written by the deploy script.
 */

import { Networks } from "@stellar/stellar-sdk";

import type { NetworkOptions } from "./client.js";

export const TESTNET: NetworkOptions = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: Networks.TESTNET,
};

export const MAINNET_PASSPHRASE = Networks.PUBLIC;

/**
 * Mainnet through a public RPC listed in the Stellar docs. It is shared and
 * rate-limited, so pass your own `rpcUrl` for anything but light reads.
 */
export const MAINNET: NetworkOptions = {
  rpcUrl: "https://mainnet.sorobanrpc.com",
  networkPassphrase: Networks.PUBLIC,
};

/** Oracle contracts on testnet, as published by each provider. */
export const TESTNET_ORACLES = {
  reflector: {
    /** Stellar DEX prices (SEP-40, Asset::Stellar). */
    dex: "CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP",
    /** External CEX and DEX prices (SEP-40, Asset::Other tickers). */
    cex: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
    /** Fiat exchange rates (SEP-40). */
    fiat: "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W",
  },
  redstone: {
    /** Multi-feed price adapter: BTC, ETH, XLM, USDC, PYUSD, SolvBTC. */
    adapter: "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3",
  },
  chainlink: {
    /** Data Feeds proxy. */
    proxy: "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4",
    feeds: {
      "BTC/USD": "01a0b4d920000332000000000000000000000000000000000000000000000000",
    },
  },
} as const;

/** Oracle contracts on mainnet, as published by each provider. */
export const MAINNET_ORACLES = {
  reflector: {
    dex: "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M",
    cex: "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN",
    fiat: "CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC",
  },
  redstone: {
    adapter: "CA526Y2NQWGWVVQ7RFFPGAZMU66PSYJ3UC2MTVAV4ZU7OM5BOPHDXUSG",
  },
  chainlink: {
    proxy: "CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ",
  },
} as const;

/** The shape of `deployments/<network>.json`. */
export interface Deployment {
  network: "testnet" | "mainnet";
  deployedAt: string;
  deployer: string;
  wasmHashes: Record<string, string>;
  /** Parallax guarding live testnet feeds. */
  live: {
    parallax: string;
    /**
     * Guarded assets. `address` is set when the asset is keyed by its
     * Stellar token contract (as Blend pools ask for it), and `null` when it
     * is keyed by ticker (`Asset::Other`).
     */
    assets: { symbol: string; address: string | null; sources: string[] }[];
  };
  /** The attack replay: mock feeds, demo tokens and two pools. */
  replay: null | {
    parallax: string;
    feeds: { label: string; contract: string }[];
    collateral: { code: string; contract: string };
    debt: { code: string; contract: string };
    naivePool: string;
    guardedPool: string;
    attacker: string;
    transactions: ReplayStep[];
  };
  /** The same attack on Blend's own pool contracts. */
  blend?: {
    wasmHashes: Record<string, string>;
    parallax: string;
    naivePool: string;
    guardedPool: string;
    attacker: string;
    transactions: ReplayStep[];
  };
  /** The stage behind the app's "Be the liar" page. */
  arena?: {
    contract: string;
    wasmHash: string;
    guardWasmHash: string;
    collateral: string;
    debt: string;
  };
}

/**
 * One recorded step. `ok` is false when the contract refused, in which case
 * `hash` is the failed transaction.
 */
export interface ReplayStep {
  step: string;
  hash: string;
  ok: boolean;
  note: string;
}
