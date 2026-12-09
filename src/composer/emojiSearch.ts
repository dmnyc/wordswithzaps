/**
 * Emoji search, ported from Sidecar's composer. Each row gets a haystack: its
 * name, CLDR keywords and any alias, lowercased, punctuation flattened to
 * spaces, with a leading space so a query matches at the start of any word
 * ("eyes" finds "smiling face with heart-eyes"; "ital" finds "flag Italy").
 */
import type { EmojiGroup } from "./emojiData";

export type IndexedEmoji = [char: string, name: string, haystack: string];
export type IndexedGroup = [name: string, rows: IndexedEmoji[]];

export const EMOJI_SEARCH_MAX = 120;

// Words no emoji dataset carries, because they are associations rather than
// descriptions. Add one the moment you type it and get nothing.
const EMOJI_ALIASES: Record<string, string[]> = {
  spock: ["🖖"],
  llap: ["🖖"],
  italian: ["🇮🇹", "🍕", "🍝", "🤌"],
  zap: ["⚡"],
  bitcoin: ["₿", "🟠"],
  sats: ["⚡"],
  nostr: ["🟣", "🤙"],
  gm: ["☀️", "🌅"],
};

const flatten = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");

export function emojiQuery(raw: string): string {
  return flatten(raw).trim();
}

export function indexEmoji(table: EmojiGroup[]): IndexedGroup[] {
  const extra = new Map<string, string>();
  for (const [term, chars] of Object.entries(EMOJI_ALIASES)) {
    for (const ch of chars) extra.set(ch, (extra.get(ch) ?? "") + " " + term);
  }
  return table.map(([group, rows]) => [
    group,
    rows.map(([ch, name, keywords]) => [
      ch,
      name,
      " " + flatten(`${name} ${keywords ?? ""}${extra.get(ch) ?? ""}`),
    ]),
  ]);
}

export function searchEmoji(
  groups: IndexedGroup[],
  raw: string,
  max: number = EMOJI_SEARCH_MAX,
): IndexedEmoji[] {
  const q = emojiQuery(raw);
  if (!q) return [];
  const needle = " " + q;
  const hits: IndexedEmoji[] = [];
  for (const [, rows] of groups) {
    for (const row of rows) {
      if (row[2].includes(needle)) {
        hits.push(row);
        if (hits.length >= max) return hits;
      }
    }
  }
  return hits;
}
