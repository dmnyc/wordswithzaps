/**
 * What a NIP-51 mute list (kind 10000) mutes in the bell, following Sidecar.
 *
 * A mute list carries more than people: `t` hashtags, `word` muted words and
 * `e` threads as well, in its public tags and in its encrypted content. All
 * four hide a notification. Word mutes also match the sender's display name,
 * the one part of a row the sender fully controls and the reader sees first.
 */
import type { Notification } from "../stores/notificationStore";

export interface MuteSet {
  pubkeys: Set<string>;
  hashtags: Set<string>;
  words: string[];
  threads: Set<string>;
  size: number;
}

export const emptyMuteSet = (): MuteSet => ({
  pubkeys: new Set(),
  hashtags: new Set(),
  words: [],
  threads: new Set(),
  size: 0,
});

export function collectMuteTags(tags: unknown, into: MuteSet): MuteSet {
  for (const t of Array.isArray(tags) ? tags : []) {
    if (!Array.isArray(t) || !t[1]) continue;
    const v = String(t[1]);
    if (t[0] === "p") into.pubkeys.add(v);
    else if (t[0] === "t") into.hashtags.add(v.replace(/^#/, "").toLowerCase());
    else if (t[0] === "word") into.words.push(v.toLowerCase());
    else if (t[0] === "e") into.threads.add(v);
  }
  into.size = into.pubkeys.size + into.hashtags.size + into.words.length + into.threads.size;
  return into;
}

const MUTE_WORDISH = /[\p{L}\p{N}_]/u;
const isWordish = (s: string) => !!s && [...s].every((c) => MUTE_WORDISH.test(c));

/**
 * A single word matches on word boundaries; anything else (a phrase, an emoji,
 * something with punctuation) matches as a plain substring. Muting "ass"
 * should not silence a note about a class, but "gm " or "🔥" has no
 * boundaries to speak of.
 */
export function mutedTermHit(haystack: string, needle: string): boolean {
  if (!needle || !haystack) return false;
  if (!isWordish(needle)) return haystack.includes(needle);
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    const before = haystack[i - 1];
    const after = haystack[i + needle.length];
    if (
      (before === undefined || !MUTE_WORDISH.test(before)) &&
      (after === undefined || !MUTE_WORDISH.test(after))
    ) {
      return true;
    }
    i = haystack.indexOf(needle, i + 1);
  }
  return false;
}

/** "#tag" written in the text, not followed by more word characters. */
export function mutedHashtagInText(text: string, tag: string): boolean {
  const lit = "#" + tag;
  let i = text.indexOf(lit);
  while (i !== -1) {
    const after = text[i + lit.length];
    if (after === undefined || !MUTE_WORDISH.test(after)) return true;
    i = text.indexOf(lit, i + 1);
  }
  return false;
}

/**
 * Should the bell hide this notification? `fromPubkey` is already the person
 * (for a zap, the zapper from the zap request, not the LNURL service that
 * signed the receipt). `senderName` is their display name, when known.
 */
export function isMutedNotification(
  mute: MuteSet,
  n: Pick<Notification, "fromPubkey" | "content" | "tags" | "eventId">,
  senderName?: string,
): boolean {
  if (!mute.size) return false;
  if (mute.pubkeys.has(n.fromPubkey)) return true;

  const text = (n.content ?? "").toLowerCase();
  const tags = n.tags ?? [];

  if (mute.threads.size) {
    if (n.eventId && mute.threads.has(n.eventId)) return true;
    for (const t of tags) {
      // e = the thread, q = a quote of it, E = the NIP-22 root of a comment
      if ((t[0] === "e" || t[0] === "q" || t[0] === "E") && t[1] && mute.threads.has(t[1])) {
        return true;
      }
    }
  }
  if (mute.hashtags.size) {
    for (const t of tags) {
      if (t[0] === "t" && t[1] && mute.hashtags.has(t[1].replace(/^#/, "").toLowerCase())) {
        return true;
      }
    }
    for (const tag of mute.hashtags) if (mutedHashtagInText(text, tag)) return true;
  }
  if (mute.words.length) {
    for (const w of mute.words) if (mutedTermHit(text, w)) return true;
    if (senderName) {
      const name = senderName.toLowerCase();
      for (const w of mute.words) if (mutedTermHit(name, w)) return true;
    }
  }
  return false;
}
