/**
 * Freighter as a `Signer` for the client. Used only for the optional
 * "store a baseline" button: checkpoint is permissionless, so any testnet
 * account can call it and pays only a testnet fee.
 */

import { getNetworkDetails, isConnected, requestAccess, signTransaction } from "@stellar/freighter-api";
import type { Signer } from "@parallax-oracle/client";

import { network } from "./network";

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}

export async function connectFreighter(): Promise<Signer> {
  const connected = await isConnected();
  if (!connected.isConnected) {
    throw new Error("Freighter isn't installed in this browser. Install it from freighter.app, then try again.");
  }
  const access = await requestAccess();
  if (access.error) throw new Error(message(access.error));
  const details = await getNetworkDetails();
  if (details.error) throw new Error(message(details.error));
  if (details.networkPassphrase !== network.networkPassphrase) {
    throw new Error("Freighter is on another network. Switch it to Testnet, then try again.");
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
