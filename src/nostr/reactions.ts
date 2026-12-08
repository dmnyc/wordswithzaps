/**
 * Reactions (NIP-25, kind 7) to notes in the bell. Follows Sidecar: eight
 * quick reactions, the picked emoji sent as is, and tags for the note, its
 * author and its kind, each hinted with the author's write relay. No
 * un-reacting.
 */
import { createEvent, fetchUserReadRelays, publishEvent } from "./client";
import { firstHint } from "./threadReply";
import { writeRelayHints } from "./relayHints";

/** Sidecar's quick reactions, in its order. */
export const QUICK_REACTIONS = ["❤️", "🔥", "👍", "😂", "🙌", "🤙", "😮", "🫡"] as const;

export interface ReactionTarget {
  id: string;
  pubkey: string;
  kind?: number;
  /** Where the note was seen. */
  relay?: string;
  /** The author's write relay, the preferred hint. */
  authorRelay?: string;
}

export function buildReactionTags(target: ReactionTarget): string[][] {
  const hint = firstHint(target.authorRelay, target.relay);
  return [
    ["e", target.id, hint, target.pubkey],
    hint ? ["p", target.pubkey, hint] : ["p", target.pubkey],
    ["k", String(target.kind ?? 1)],
  ];
}

/** Publishes the reaction; rejects when no relay took it. */
export async function publishReaction(target: ReactionTarget, emoji: string): Promise<void> {
  const [readRelays, hintFor] = await Promise.all([
    fetchUserReadRelays(target.pubkey).catch(() => [] as string[]),
    writeRelayHints([target.pubkey]),
  ]);
  const tags = buildReactionTags({ ...target, authorRelay: hintFor(target.pubkey) });
  const event = createEvent(7, emoji, tags);
  const confirmed = await publishEvent(event, { additionalRelays: readRelays.slice(0, 6) });
  if (confirmed.size === 0) throw new Error("No relay accepted the reaction");
}
