import { Account, Keypair, rpc } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ContractClient, keypairSigner } from "../src/index.js";

const CONTRACT = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";

describe("ContractClient.write", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("gives up soon after the transaction can no longer land", async () => {
    vi.useFakeTimers();
    const keys = Keypair.random();
    const client = new ContractClient(CONTRACT, {
      rpcUrl: "https://rpc.invalid",
      networkPassphrase: "Test SDF Network ; September 2015",
    });
    vi.spyOn(client.server, "getAccount").mockResolvedValue(new Account(keys.publicKey(), "1"));
    vi.spyOn(client.server, "prepareTransaction").mockImplementation(async (tx) => tx as never);
    vi.spyOn(client.server, "sendTransaction").mockResolvedValue({ status: "PENDING", hash: "ab".repeat(32) } as never);
    const polls = vi
      .spyOn(client.server, "getTransaction")
      .mockResolvedValue({ status: rpc.Api.GetTransactionStatus.NOT_FOUND } as never);

    const started = Date.now();
    const sent = expect(client.write(keypairSigner(keys.secret()), "assets")).rejects.toThrow("NOT_FOUND");
    await vi.runAllTimersAsync();
    await sent;

    // A transaction is valid for 60 seconds; no player should wait much longer.
    expect(polls.mock.calls.length).toBeGreaterThan(60);
    expect(Date.now() - started).toBeLessThan(70_000);
  });
});
