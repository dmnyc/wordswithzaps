/**
 * Helpers for @-mentions. The reply box makes each mention an atomic pill
 * that holds its NIP-27 `nostr:npub…` address (src/composer/mentionEditor.ts);
 * these read mentions out of posted text (for `p` tags), rank people against
 * what was typed, and turn drafts saved before pills (`@Name` plus a list of
 * picked people) into `nostr:` mentions.
 */
import { nip19 } from "nostr-tools";
import { mentionPubkey } from "./noteContent";

export interface PickedMention {
  name: string;
  pubkey: string;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Each picked `@Name` still in the text, as `nostr:npub…`. Longest names first. */
export function encodeMentions(text: string, mentions: PickedMention[]): string {
  let out = text;
  const byLength = [...mentions].sort((a, b) => b.name.length - a.name.length);
  for (const m of byLength) {
    let npub: string;
    try {
      npub = nip19.npubEncode(m.pubkey);
    } catch {
      continue;
    }
    // "@Name" as a whole: not followed by more of a word ("@Keith" in "@Keithy").
    const re = new RegExp(`(^|[^\\p{L}\\p{N}_])@${escape(m.name)}(?![\\p{L}\\p{N}_])`, "gu");
    out = out.replace(re, (_all, lead: string) => `${lead}nostr:${npub}`);
  }
  return out;
}

/** Hex pubkeys mentioned in a note's text (`nostr:npub…`/`nprofile…`), in order, once each. */
export function mentionedPubkeys(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/nostr:(?:npub|nprofile)1[02-9ac-hj-np-z]+/gi)) {
    const pk = mentionPubkey(m[0]);
    if (pk && !out.includes(pk)) out.push(pk);
  }
  return out;
}

/**
 * How well a profile matches what was typed after "@" (already lowercased):
 * 0 a name exactly, 1 a name starting with it, 2 a word in a name starting
 * with it, 3 a NIP-05 starting with it, 4 a name containing it; -1 no match.
 */
export function followMatchScore(
  p: { name?: string; displayName?: string; nip05?: string },
  q: string,
): number {
  if (!q) return -1;
  const names = [p.displayName, p.name]
    .filter((n): n is string => Boolean(n))
    .map((n) => n.trim().toLowerCase());
  if (names.includes(q)) return 0;
  if (names.some((n) => n.startsWith(q))) return 1;
  if (names.some((n) => n.split(/[\s._-]+/).some((w) => w.startsWith(q)))) return 2;
  if (p.nip05 && p.nip05.toLowerCase().replace(/^_@/, "").startsWith(q)) return 3;
  if (names.some((n) => n.includes(q))) return 4;
  return -1;
}
