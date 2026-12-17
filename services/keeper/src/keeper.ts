/**
 * One keeper pass: for every guarded asset, read the guard's report and,
 * when every source agrees and the baseline is due, store a checkpoint.
 *
 * `checkpoint` is permissionless and rate-limited on chain, so running
 * several keepers is safe: the loser of a race just gets BaselineTooRecent.
 */

import {
  type Asset,
  type Report,
  type Signer,
  ContractCallError,
  ParallaxClient,
  Verdict,
  STATUS_TEXT,
  VERDICT_TEXT,
  assetKey,
  assetLabel,
  formatPrice,
  unanimous,
} from "@parallax-oracle/client";

export interface AssetStatus {
  contract: string;
  contractId: string;
  asset: Asset;
  label: string;
  verdict: Verdict;
  verdictText: string;
  price: string;
  sourcesUsed: number;
  outliers: number;
  baseline: string | null;
  baselineAge: number | null;
  /** Each source's reading, so a refusal can be explained. */
  readings: { label: string; status: string; price: string; ageSeconds: number | null }[];
  lastCheckpoint?: { hash: string; at: string; price: string };
  lastError?: string;
  checkedAt: string;
}

export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
}

/**
 * Whether a checkpoint is worth sending now. The contract stores a baseline
 * only when every source agrees, so a price carried by a majority is not
 * worth a transaction: it would fail with NotUnanimous.
 */
export function checkpointDue(report: Report, baselineTimestamp: number | null, resolution: number, now: number): boolean {
  if (report.verdict !== Verdict.Accepted || !unanimous(report)) return false;
  if (baselineTimestamp === null) return true;
  return now - baselineTimestamp >= resolution;
}

export class Keeper {
  readonly status = new Map<string, AssetStatus>();

  constructor(
    private readonly targets: { name: string; client: ParallaxClient }[],
    private readonly signer: Signer | undefined,
    private readonly log: Logger,
  ) {}

  async runOnce(now = Math.floor(Date.now() / 1000)): Promise<void> {
    for (const { name, client } of this.targets) {
      let assets: Asset[];
      let decimals: number;
      let resolution: number;
      try {
        [assets, decimals, resolution] = await Promise.all([client.assets(), client.decimals(), client.resolution()]);
      } catch (e) {
        this.log.warn(`${name}: cannot read contract ${client.contractId}: ${(e as Error).message}`);
        continue;
      }
      for (const asset of assets) {
        await this.keepAsset(name, client, asset, decimals, resolution, now);
      }
    }
  }

  private async keepAsset(
    name: string,
    client: ParallaxClient,
    asset: Asset,
    decimals: number,
    resolution: number,
    now: number,
  ): Promise<void> {
    const key = `${client.contractId}:${assetKey(asset)}`;
    const previous = this.status.get(key);
    try {
      const [report, baseline] = await Promise.all([client.check(asset), client.baseline(asset)]);
      const status: AssetStatus = {
        contract: name,
        contractId: client.contractId,
        asset,
        label: assetLabel(asset),
        verdict: report.verdict,
        verdictText: VERDICT_TEXT[report.verdict],
        price: formatPrice(report.price, decimals),
        sourcesUsed: report.sourcesUsed,
        outliers: report.outliers,
        baseline: baseline ? formatPrice(baseline.price, decimals) : null,
        baselineAge: baseline ? now - baseline.timestamp : null,
        readings: report.readings.map((r) => ({
          label: r.label,
          status: STATUS_TEXT[r.status],
          price: formatPrice(r.price, decimals),
          ageSeconds: r.timestamp > 0 ? now - r.timestamp : null,
        })),
        lastCheckpoint: previous?.lastCheckpoint,
        checkedAt: new Date(now * 1000).toISOString(),
      };
      if (report.verdict !== Verdict.Accepted) {
        const why = status.readings
          .map((r) => `${r.label} ${r.status}${r.ageSeconds !== null ? ` (${r.ageSeconds}s old, ${r.price})` : ""}`)
          .join(", ");
        this.log.warn(`${name} ${status.label}: ${status.verdictText} [${why || "no readings"}]`);
      }
      if (this.signer && checkpointDue(report, baseline?.timestamp ?? null, resolution, now)) {
        try {
          const sent = await client.checkpoint(this.signer, asset);
          status.lastCheckpoint = {
            hash: sent.hash,
            at: new Date().toISOString(),
            price: sent.result ? formatPrice(sent.result.price, decimals) : status.price,
          };
          status.baseline = status.lastCheckpoint.price;
          status.baselineAge = 0;
          this.log.info(`${name} ${status.label}: checkpoint ${status.lastCheckpoint.price} in ${sent.hash}`);
        } catch (e) {
          const err = e as ContractCallError;
          if (err.errorName === "BaselineTooRecent") {
            this.log.info(`${name} ${status.label}: another keeper checkpointed first`);
          } else {
            status.lastError = err.message;
            this.log.warn(`${name} ${status.label}: checkpoint failed: ${err.message}`);
          }
        }
      }
      this.status.set(key, status);
    } catch (e) {
      this.log.warn(`${name} ${assetLabel(asset)}: read failed: ${(e as Error).message}`);
      if (previous) this.status.set(key, { ...previous, lastError: (e as Error).message });
    }
  }
}
