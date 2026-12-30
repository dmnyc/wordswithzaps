import { npubEncode } from "nostr-tools/nip19";

/** Stands in for a player's name until their profile loads. Never the hex key. */
export function shortNpub(pubkey: string): string {
  if (!/^[0-9a-f]{64}$/i.test(pubkey)) return "Unknown player";
  const npub = npubEncode(pubkey);
  return `${npub.slice(0, 10)}…${npub.slice(-4)}`;
}
