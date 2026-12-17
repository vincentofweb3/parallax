/**
 * Clients for Parallax and the demo lending pool.
 *
 * Reads are simulated against Stellar RPC and cost nothing. Writes are
 * prepared, signed by a `Signer` you supply (a secret key for scripts, a
 * wallet for the web app), sent and polled until they land.
 */

import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";

import {
  assetToScVal,
  changeToScVal,
  decode,
  nativeToAsset,
  nativeToConfig,
  nativeToPending,
  nativeToPriceData,
  nativeToReport,
  nativeToSource,
  sourcesToScVal,
} from "./scval.js";
import type { Asset, Change, Config, Pending, PriceData, Report, Source } from "./types.js";
import { PARALLAX_ERRORS } from "./types.js";

/** An account with no keys, used as the source of read-only simulations. */
const READ_ONLY_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** How long one RPC request may take before it fails, in milliseconds. */
const REQUEST_TIMEOUT = 20_000;
/** Seconds a sent transaction stays valid. After this it can never land. */
const TX_LIFETIME = 60;

export interface NetworkOptions {
  rpcUrl: string;
  networkPassphrase: string;
  /** Allow plain http (local quickstart only). */
  allowHttp?: boolean;
}

/** Signs a transaction envelope (base64 XDR) and returns the signed one. */
export interface Signer {
  publicKey: string;
  signTransaction(txXdr: string, opts: { networkPassphrase: string }): Promise<string>;
}

/** A signer backed by a secret key. For scripts and the keeper only. */
export function keypairSigner(secret: string): Signer {
  const kp = Keypair.fromSecret(secret);
  return {
    publicKey: kp.publicKey(),
    async signTransaction(txXdr, { networkPassphrase }) {
      const tx = TransactionBuilder.fromXDR(txXdr, networkPassphrase);
      tx.sign(kp);
      return tx.toXDR();
    },
  };
}

export interface SentTransaction<T> {
  hash: string;
  ledger: number;
  result: T;
}

/** A contract call failed. `code` is the contract's error number, if any. */
export class ContractCallError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly errorName?: string,
  ) {
    super(message);
    this.name = "ContractCallError";
  }
}

/** Pull `Error(Contract, #N)` out of a simulation or result error. */
export function contractErrorCode(text: string): number | undefined {
  const m = /Error\(Contract, #(\d+)\)/.exec(text);
  return m ? Number(m[1]) : undefined;
}

export class ContractClient {
  readonly server: rpc.Server;
  readonly contract: Contract;

  constructor(
    readonly contractId: string,
    readonly network: NetworkOptions,
    private readonly errorNames: Record<number, string> = {},
  ) {
    this.server = new rpc.Server(network.rpcUrl, { allowHttp: network.allowHttp ?? false, timeout: REQUEST_TIMEOUT });
    this.contract = new Contract(contractId);
  }

  private fail(text: string): never {
    const code = contractErrorCode(text);
    const name = code !== undefined ? this.errorNames[code] : undefined;
    throw new ContractCallError(name ? `${name} (contract error ${code})` : text, code, name);
  }

  /** Simulate a call and return its decoded result. */
  async read(method: string, ...args: xdr.ScVal[]): Promise<unknown> {
    const tx = new TransactionBuilder(new Account(READ_ONLY_ACCOUNT, "0"), {
      fee: BASE_FEE,
      networkPassphrase: this.network.networkPassphrase,
    })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) this.fail(sim.error);
    if (!sim.result) throw new ContractCallError(`${method} returned no result`);
    return decode(sim.result.retval);
  }

  /** Prepare, sign, send and wait for a call. */
  async write(signer: Signer, method: string, ...args: xdr.ScVal[]): Promise<SentTransaction<unknown>> {
    const source = await this.server.getAccount(signer.publicKey);
    const built = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: this.network.networkPassphrase,
    })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(TX_LIFETIME)
      .build();
    let prepared;
    try {
      prepared = await this.server.prepareTransaction(built);
    } catch (e) {
      this.fail(e instanceof Error ? e.message : String(e));
    }
    const signed = await signer.signTransaction(prepared.toXDR(), {
      networkPassphrase: this.network.networkPassphrase,
    });
    const tx = TransactionBuilder.fromXDR(signed, this.network.networkPassphrase);
    const sent = await this.server.sendTransaction(tx);
    if (sent.status === "ERROR" || sent.status === "DUPLICATE" || sent.status === "TRY_AGAIN_LATER") {
      throw new ContractCallError(`${method} was not accepted: ${sent.status}`);
    }
    // Once a second until it lands or can no longer land.
    const final = await this.server.pollTransaction(sent.hash, {
      attempts: TX_LIFETIME + 5,
      sleepStrategy: rpc.BasicSleepStrategy,
    });
    if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      const detail =
        final.status === rpc.Api.GetTransactionStatus.FAILED ? final.resultXdr.toXDR("base64") : final.status;
      throw new ContractCallError(`${method} failed in transaction ${sent.hash}: ${detail}`);
    }
    return {
      hash: sent.hash,
      ledger: final.ledger,
      result: final.returnValue ? decode(final.returnValue) : undefined,
    };
  }
}

/** Typed client for a Parallax contract. */
export class ParallaxClient extends ContractClient {
  constructor(contractId: string, network: NetworkOptions) {
    super(contractId, network, PARALLAX_ERRORS);
  }

  // SEP-40 ------------------------------------------------------------------

  async base(): Promise<Asset> {
    return nativeToAsset(await this.read("base"));
  }
  async assets(): Promise<Asset[]> {
    return ((await this.read("assets")) as unknown[]).map(nativeToAsset);
  }
  async decimals(): Promise<number> {
    return Number(await this.read("decimals"));
  }
  async resolution(): Promise<number> {
    return Number(await this.read("resolution"));
  }
  async lastprice(asset: Asset): Promise<PriceData | null> {
    return nativeToPriceData(await this.read("lastprice", assetToScVal(asset)));
  }

  // Explanations --------------------------------------------------------------

  async check(asset: Asset): Promise<Report> {
    return nativeToReport(await this.read("check", assetToScVal(asset)));
  }
  async sources(asset: Asset): Promise<Source[]> {
    return ((await this.read("sources", assetToScVal(asset))) as unknown[]).map(nativeToSource);
  }
  async config(): Promise<Config> {
    return nativeToConfig(await this.read("config"));
  }
  async baseline(asset: Asset): Promise<PriceData | null> {
    return nativeToPriceData(await this.read("baseline", assetToScVal(asset)));
  }
  async admin(): Promise<string> {
    return String(await this.read("admin"));
  }
  async timelock(): Promise<number> {
    return Number(await this.read("timelock"));
  }
  async pending(): Promise<Pending | null> {
    return nativeToPending(await this.read("pending"));
  }

  // Writes ----------------------------------------------------------------------

  async checkpoint(signer: Signer, asset: Asset): Promise<SentTransaction<PriceData | null>> {
    const sent = await this.write(signer, "checkpoint", assetToScVal(asset));
    return { ...sent, result: nativeToPriceData(sent.result) };
  }
  async addAsset(signer: Signer, asset: Asset, sources: Source[]): Promise<SentTransaction<void>> {
    const sent = await this.write(signer, "add_asset", assetToScVal(asset), sourcesToScVal(sources));
    return { ...sent, result: undefined };
  }
  async propose(signer: Signer, change: Change): Promise<SentTransaction<number>> {
    const sent = await this.write(signer, "propose", changeToScVal(change));
    return { ...sent, result: Number(sent.result) };
  }
  async execute(signer: Signer): Promise<SentTransaction<void>> {
    const sent = await this.write(signer, "execute");
    return { ...sent, result: undefined };
  }
  async cancel(signer: Signer): Promise<SentTransaction<void>> {
    const sent = await this.write(signer, "cancel");
    return { ...sent, result: undefined };
  }
}

export const MINI_LEND_ERRORS: Record<number, string> = {
  1: "OraclePriceUnavailable",
  2: "InsufficientCollateral",
  3: "InsufficientLiquidity",
  4: "InvalidAmount",
  5: "Overflow",
};

export interface Position {
  collateral: bigint;
  debt: bigint;
}

/** Client for the demo lending pool used in the attack replay. */
export class MiniLendClient extends ContractClient {
  constructor(contractId: string, network: NetworkOptions) {
    super(contractId, network, MINI_LEND_ERRORS);
  }

  async position(user: string): Promise<Position> {
    const r = (await this.read("position", nativeToScVal(user, { type: "address" }))) as Record<string, bigint>;
    return { collateral: BigInt(r.collateral), debt: BigInt(r.debt) };
  }

  async settings(): Promise<{ oracle: string; collateral: string; debt: string; collateralFactorBps: number }> {
    const r = (await this.read("settings")) as Record<string, unknown>;
    return {
      oracle: String(r.oracle),
      collateral: String(r.collateral),
      debt: String(r.debt),
      collateralFactorBps: Number(r.collateral_factor_bps),
    };
  }

  private amountCall(method: string, signer: Signer, amount: bigint) {
    return this.write(
      signer,
      method,
      nativeToScVal(signer.publicKey, { type: "address" }),
      nativeToScVal(amount, { type: "i128" }),
    );
  }

  supply(signer: Signer, amount: bigint) {
    return this.amountCall("supply", signer, amount);
  }
  deposit(signer: Signer, amount: bigint) {
    return this.amountCall("deposit", signer, amount);
  }
  borrow(signer: Signer, amount: bigint) {
    return this.amountCall("borrow", signer, amount);
  }
  repay(signer: Signer, amount: bigint) {
    return this.amountCall("repay", signer, amount);
  }
  withdraw(signer: Signer, amount: bigint) {
    return this.amountCall("withdraw", signer, amount);
  }
}

/** Read a token balance through its contract (SEP-41). */
export async function tokenBalance(tokenId: string, holder: string, network: NetworkOptions): Promise<bigint> {
  const c = new ContractClient(tokenId, network);
  return BigInt((await c.read("balance", nativeToScVal(holder, { type: "address" }))) as bigint);
}
