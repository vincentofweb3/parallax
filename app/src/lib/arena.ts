/**
 * The game behind the "Be the liar" page.
 *
 * `LiveArena` plays on testnet. It makes a throwaway key in this tab, funds
 * it with Friendbot and calls the arena contract, which deploys a private
 * guard, three feeds and two pools for that key. Nothing is stored, and the
 * key is gone when the tab closes.
 *
 * `LocalArena` plays the same moves in the page with the guard's TypeScript
 * port, for builds with no arena deployed or when testnet can't be reached.
 * The page says which one is running.
 */

import { Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import {
  ContractClient,
  DEFAULT_CONFIG,
  ParallaxClient,
  type Signer,
  type SimReport,
  Verdict,
  clampTo,
  evaluate,
  keypairSigner,
  stellarAsset,
  tokenBalance,
  unanimous,
} from "@parallax-oracle/client";

import { deployment, network } from "./network";

export const arena = deployment?.arena ?? null;

const ONE = 10_000_000n;
/** Millionths of a dollar, the unit the arena takes prices in. */
export const HONEST = 1_060_000;
export const LABELS = ["thin_dex", "feed_b", "feed_c"];
export const LIQUIDITY = 1_000_000;
export const COLLATERAL = 12_500;
/** 75% of $13,250: the most an honest borrower could take. */
export const HONEST_LIMIT = 9_937;

/** Everything the page shows between moves. */
export interface Board {
  round: number;
  prices: number[];
  report: Pick<SimReport, "verdict" | "price" | "readings" | "outliers">;
  baseline: bigint;
  /** Whole DUSDC left in each pool. */
  left: { naive: number; guarded: number };
  contracts: { guard: string; naive: string; guarded: string } | null;
}

/** A pool's answer: 0 lent, 1 no price, 2 not enough collateral, 3 empty. */
export interface Outcome {
  naive: number;
  guarded: number;
}

export interface Played<T> {
  board: Board;
  hash: string | null;
  result: T;
}

export interface Game {
  readonly live: boolean;
  open(): Promise<Played<null>>;
  push(index: number, micros: number): Promise<Played<null>>;
  attack(dusdc: number): Promise<Played<Outcome>>;
  /** 0 when the guard stored a new baseline, otherwise its error number. */
  rewrite(): Promise<Played<number>>;
}

interface Stage {
  round: number;
  guard: string;
  naive: string;
  guarded: string;
  prices: bigint[];
}

const address = (id: string) => nativeToScVal(id, { type: "address" });
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const whole = (units: bigint) => Number(units / ONE);

export class LiveArena implements Game {
  readonly live = true;
  private readonly keys = Keypair.random();
  private readonly signer: Signer = keypairSigner(this.keys.secret());
  private readonly client: ContractClient;
  private funded = false;

  constructor(private readonly info: NonNullable<typeof arena>) {
    this.client = new ContractClient(info.contract, network);
  }

  private async fund(): Promise<void> {
    if (this.funded) return;
    const pk = this.keys.publicKey();
    const response = await fetch(`https://friendbot.stellar.org/?addr=${pk}`, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`Friendbot didn't fund the test key (HTTP ${response.status}).`);
    // RPC can be a ledger behind Friendbot.
    for (let tries = 0; ; tries++) {
      try {
        await this.client.server.getAccount(pk);
        break;
      } catch (e) {
        if (tries >= 10) throw e;
        await new Promise((r) => window.setTimeout(r, 1_000));
      }
    }
    this.funded = true;
  }

  private async board(): Promise<Board> {
    const stage = (await this.client.read("stage", address(this.keys.publicKey()))) as Stage;
    const guard = new ParallaxClient(stage.guard, network);
    const asset = stellarAsset(this.info.collateral);
    const [report, baseline, naive, guarded] = await Promise.all([
      guard.check(asset),
      guard.baseline(asset),
      tokenBalance(this.info.debt, stage.naive, network),
      tokenBalance(this.info.debt, stage.guarded, network),
    ]);
    return {
      round: Number(stage.round),
      prices: stage.prices.map(Number),
      report,
      baseline: baseline?.price ?? 0n,
      left: { naive: whole(naive), guarded: whole(guarded) },
      contracts: { guard: stage.guard, naive: stage.naive, guarded: stage.guarded },
    };
  }

  private async play(method: string, ...args: Parameters<ContractClient["write"]>[2][]) {
    const sent = await this.client.write(this.signer, method, address(this.keys.publicKey()), ...args);
    return { hash: sent.hash, value: sent.result, board: await this.board() };
  }

  async open() {
    await this.fund();
    const { hash, board } = await this.play("open");
    return { hash, board, result: null };
  }
  async push(index: number, micros: number) {
    const { hash, board } = await this.play("push", u32(index), i128(BigInt(micros)));
    return { hash, board, result: null };
  }
  async attack(dusdc: number) {
    const { hash, board, value } = await this.play("attack", i128(BigInt(dusdc) * ONE));
    const o = value as Outcome;
    return { hash, board, result: { naive: Number(o.naive), guarded: Number(o.guarded) } };
  }
  async rewrite() {
    const { hash, board, value } = await this.play("rewrite");
    return { hash, board, result: Number(value) };
  }
}

export class LocalArena implements Game {
  readonly live = false;
  private round = 0;
  private prices = [HONEST, HONEST, HONEST];
  private baseline = BigInt(HONEST) * 10n;
  private left = { naive: LIQUIDITY, guarded: LIQUIDITY };

  private judge(useBaseline = true): SimReport {
    const now = Math.floor(Date.now() / 1000);
    const readings = this.prices.map((p, i) => ({ label: LABELS[i], price: BigInt(p) * 10n, timestamp: now }));
    const config = useBaseline ? DEFAULT_CONFIG : { ...DEFAULT_CONFIG, maxJumpBps: 0 };
    return evaluate(readings, config, now, { price: this.baseline, timestamp: now });
  }

  private played<T>(result: T): Played<T> {
    const board: Board = {
      round: this.round,
      prices: [...this.prices],
      report: this.judge(),
      baseline: this.baseline,
      left: { ...this.left },
      contracts: null,
    };
    return { board, hash: null, result };
  }

  /** One pool's answer, by mini-lend's rules. */
  private borrow(pool: "naive" | "guarded", price: number | null, dusdc: number): number {
    if (this.left[pool] === 0) return 3;
    const amount = Math.min(dusdc, this.left[pool]);
    if (price === null) return 1;
    const owed = LIQUIDITY - this.left[pool] + amount;
    if (owed > COLLATERAL * price * 0.75) return 2;
    this.left[pool] -= amount;
    return 0;
  }

  async open() {
    this.round += 1;
    this.prices = [HONEST, HONEST, HONEST];
    this.baseline = BigInt(HONEST) * 10n;
    this.left = { naive: LIQUIDITY, guarded: LIQUIDITY };
    return this.played(null);
  }
  async push(index: number, micros: number) {
    this.prices[index] = micros;
    return this.played(null);
  }
  async attack(dusdc: number) {
    const report = this.judge();
    const guarded = report.verdict === Verdict.Accepted ? Number(report.price) / 1e7 : null;
    return this.played({
      naive: this.borrow("naive", this.prices[0] / 1e6, dusdc),
      guarded: this.borrow("guarded", guarded, dusdc),
    });
  }
  async rewrite() {
    const report = this.judge(false);
    if (report.verdict !== Verdict.Accepted) return this.played(9);
    if (!unanimous(report)) return this.played(13);
    this.baseline = clampTo(report.price, this.baseline, DEFAULT_CONFIG.maxJumpBps);
    return this.played(0);
  }
}
