/**
 * Varial (the wallet called Freighter until October 2026) as a `Signer` for
 * the client. Used only for the optional
 * "store a baseline" button: checkpoint is permissionless, so any testnet
 * account can call it and pays only a testnet fee.
 */

import { getNetworkDetails, isConnected, requestAccess, signTransaction } from "@stellar/varial-sdk";
import type { Signer } from "@parallax-oracle/client";

import { network } from "./network";

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}

export async function connectVarial(): Promise<Signer> {
  const connected = await isConnected();
  if (!connected.isConnected) {
    throw new Error("Varial (formerly Freighter) isn't installed in this browser. Install it from varialwallet.com, then try again.");
  }
  const access = await requestAccess();
  if (access.error) throw new Error(message(access.error));
  const details = await getNetworkDetails();
  if (details.error) throw new Error(message(details.error));
  if (details.networkPassphrase !== network.networkPassphrase) {
    throw new Error("Varial is on another network. Switch it to Testnet, then try again.");
  }
  const address = access.address;
  return {
    publicKey: address,
    async signTransaction(txXdr, { networkPassphrase }) {
      const signed = await signTransaction(txXdr, { networkPassphrase, address });
      if (signed.error) throw new Error(message(signed.error));
      return signed.signedTxXdr;
    },
  };
}
