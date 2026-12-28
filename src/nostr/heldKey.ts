import { NDKPrivateKeySigner } from "@nostr-dev-kit/ndk";
import { hexToBytes } from "@noble/hashes/utils";
import { getPublicKey } from "nostr-tools/pure";
import { getNDK } from "./client";

/** The key this browser signs with, if it's this account's. */
export function heldKey(pubkey: string): string | null {
  const signer = getNDK().signer;
  if (!(signer instanceof NDKPrivateKeySigner) || !signer.privateKey) return null;
  return getPublicKey(hexToBytes(signer.privateKey)) === pubkey ? signer.privateKey : null;
}
