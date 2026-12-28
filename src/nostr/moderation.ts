/**
 * Relay side of the moderation store: read your newest replaceable list
 * (mute list, follow list) and decrypt a mute list's private entries.
 */
import { fetchEvents, getDiscoveryRelayUrls } from "./client";
import { decryptDirectMessage, decryptMessage } from "./encryption";

export interface ListEvent {
  id: string;
  tags: string[][];
  content: string;
  createdAt: number;
}

/** Your newest event of a replaceable kind, or null if no relay had one. */
export async function fetchLatestList(pubkey: string, kind: number): Promise<ListEvent | null> {
  const relayUrls = await getDiscoveryRelayUrls([pubkey]);
  const events = await fetchEvents(
    { kinds: [kind], authors: [pubkey], limit: 5 },
    { relayUrls, timeoutMs: 6000 },
  );
  const newest = events
    .filter((e) => e.pubkey === pubkey && e.kind === kind)
    .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
  if (!newest?.id) return null;
  return { id: newest.id, tags: newest.tags, content: newest.content ?? "", createdAt: newest.created_at ?? 0 };
}

/**
 * The private entries of a NIP-51 list, encrypted to yourself. Lists written
 * before NIP-44 use NIP-04, recognizable by its "?iv=" suffix.
 */
export async function decryptOwnList(pubkey: string, content: string): Promise<string[][]> {
  const plaintext = content.includes("?iv=")
    ? await decryptDirectMessage(pubkey, content)
    : await decryptMessage(pubkey, content);
  const parsed: unknown = JSON.parse(plaintext);
  return Array.isArray(parsed)
    ? parsed.filter((t): t is string[] => Array.isArray(t) && t.every((v) => typeof v === "string"))
    : [];
}
