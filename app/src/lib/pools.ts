/**
 * Reads a Blend pool and works out how its prices are protected: which
 * oracle contracts stand behind it, what each reserve is priced at now, and
 * which independent oracle networks price the same token. Read-only, on
 * mainnet or testnet, with no wallet.
 */

import { nativeToScVal } from "@stellar/stellar-sdk";
import {
  ContractClient,
  DEFAULT_CONFIG,
  MAINNET_ORACLES,
  type NetworkOptions,
  type PriceData,
  type RawReading,
  type SimReport,
  TESTNET_ORACLES,
  assetToScVal,
  evaluate,
  nativeToPriceData,
  otherAsset,
  stellarAsset,
} from "@parallax-oracle/client";

import { PARALLAX_DECIMALS } from "./feeds";
import { deployment, mainnet, network, short } from "./network";

export type PoolNetwork = "mainnet" | "testnet";

/** Pools Blend lists in blend-utils' *.contracts.json, as of December 2026. */
export const SAMPLE_POOLS: { name: string; id: string; on: PoolNetwork }[] = [
  { name: "YieldBlox pool", id: "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS", on: "mainnet" },
  { name: "Blend's fixed pool", id: "CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD", on: "mainnet" },
  { name: "Blend's testnet pool", id: "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF", on: "testnet" },
];

export interface ReserveCheck {
  address: string;
  symbol: string;
  /** What the pool's own oracle answers now. */
  poolPrice: PriceData | null;
  /** Independent networks that price this token, judged by the guard's rules. */
  guard: SimReport;
}

export interface PoolReport {
  id: string;
  on: PoolNetwork;
  oracle: string;
  /** The price contracts behind the oracle, or null when it doesn't say. */
  behind: { address: string; name: string }[] | null;
  status: number;
  reserves: ReserveCheck[];
  usesParallax: boolean;
}

const REFLECTOR_DECIMALS = 14;
const REDSTONE_DECIMALS = 8;
/** RedStone writes on a heartbeat, so it gets the most the guard allows. */
const REDSTONE_MAX_AGE = 86_400;

const rescale = (price: bigint, decimals: number) => price / 10n ** BigInt(decimals - PARALLAX_DECIMALS);

/** A read that answers null instead of failing. */
async function attempt<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch {
    return null;
  }
}

function providerName(address: string, oracles: typeof MAINNET_ORACLES | typeof TESTNET_ORACLES): string {
  if (address === oracles.reflector.dex) return "Reflector, Stellar DEX prices";
  if (address === oracles.reflector.cex) return "Reflector, external prices";
  if (address === oracles.reflector.fiat) return "Reflector, exchange rates";
  return short(address);
}

export async function checkPool(id: string, on: PoolNetwork): Promise<PoolReport> {
  const net: NetworkOptions = on === "mainnet" ? mainnet : network;
  const oracles = on === "mainnet" ? MAINNET_ORACLES : TESTNET_ORACLES;
  const contract = (address: string) => new ContractClient(address, net);
  const sep40 = async (address: string, asset: ReturnType<typeof stellarAsset>) =>
    nativeToPriceData(await contract(address).read("lastprice", assetToScVal(asset)));

  const pool = contract(id);
  const [config, list] = await Promise.all([pool.read("get_config"), pool.read("get_reserve_list")]);
  const { oracle, status } = config as { oracle: string; status: number };

  const usesParallax = on === "testnet" && oracle === deployment?.live.parallax;
  const known = providerName(oracle, oracles) !== short(oracle);
  // Blend's oracle-aggregator lists the oracles it reads.
  const listed = known ? null : ((await attempt(contract(oracle).read("oracles"))) as { address: string }[] | null);
  const behind = known
    ? [{ address: oracle, name: providerName(oracle, oracles) }]
    : (listed?.map((o) => ({ address: o.address, name: providerName(o.address, oracles) })) ?? null);
  const decimals = Number((await attempt(contract(oracle).read("decimals"))) ?? PARALLAX_DECIMALS);

  const reserves: ReserveCheck[] = [];
  // One reserve at a time: public RPCs limit how many reads run at once.
  for (const address of list as string[]) {
    const raw = String((await attempt(contract(address).read("symbol"))) ?? short(address));
    const symbol = raw === "native" ? "XLM" : raw;
    const [own, external, dex, redstone] = await Promise.all([
      attempt(sep40(oracle, stellarAsset(address))),
      /^[A-Za-z0-9_]{1,32}$/.test(symbol) ? attempt(sep40(oracles.reflector.cex, otherAsset(symbol))) : null,
      attempt(sep40(oracles.reflector.dex, stellarAsset(address))),
      attempt(contract(oracles.redstone.adapter).read("read_price_data_for_feed", nativeToScVal(symbol, { type: "string" }))),
    ]);
    const readings: RawReading[] = [];
    // Reflector counts once, however many of its feeds price the token.
    const reflector = external ?? dex;
    if (reflector) {
      readings.push({ label: "reflector", price: rescale(reflector.price, REFLECTOR_DECIMALS), timestamp: reflector.timestamp });
    }
    if (redstone) {
      const r = redstone as { price: bigint; package_timestamp: bigint };
      readings.push({
        label: "redstone",
        price: rescale(BigInt(r.price), REDSTONE_DECIMALS),
        timestamp: Math.floor(Number(r.package_timestamp) / 1000),
        maxAge: REDSTONE_MAX_AGE,
      });
    }
    reserves.push({
      address,
      symbol,
      poolPrice: own && { price: decimals >= PARALLAX_DECIMALS ? rescale(own.price, decimals) : own.price, timestamp: own.timestamp },
      guard: evaluate(readings, DEFAULT_CONFIG, Math.floor(Date.now() / 1000)),
    });
  }
  return { id, on, oracle, behind, status: Number(status), reserves, usesParallax };
}
