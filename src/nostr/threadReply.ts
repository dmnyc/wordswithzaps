/**
 * Pure helpers for replying in a game thread, following the shared composer
 * rules in editor-matrix (docs/composer-component.md, docs/composer-findings.md):
 *
 * - NIP-10 reply tags carry a relay hint and the author's pubkey on both the
 *   root and the parent `e` tag, and a nested reply keeps the root's hint and
 *   author from the parent rather than dropping them.
 * - A relay hint is a plain `wss://` URL or nothing: tag values copied from
 *   someone else's event never land in our signed note unchecked.
 * - Everyone already in the conversation is p-tagged so they are notified,
 *   deduped, and never the replier themselves.
 * - Each hashtag is a lowercase `t` tag (NIP-24), once, and not a `#` inside a
 *   link or before a bare number.
 */

import { GAME_D_TAG_PREFIX, GAME_KIND } from "../types/nostr";

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const HINT_RE = /^wss:\/\/[^\s"'<>\\]{1,200}$/i;

export const CLIENT_TAG = ["client", "Words With Zaps"];

export function isRelayHint(url: unknown): url is string {
  return typeof url === "string" && HINT_RE.test(url);
}

function isPubkey(pk: unknown): pk is string {
  return typeof pk === "string" && HEX_64_RE.test(pk);
}

/** An event being answered: enough to tag it and find its thread. */
export interface ThreadEventRef {
  id: string;
  pubkey: string;
  tags: string[][];
  /** A relay the event was seen on, used as its hint. */
  relay?: string;
}

/** Lowercase `t` tags for each hashtag in the text, once each. */
export function hashtagTags(text: string): string[][] {
  const seen = new Set<string>();
  const out: string[][] = [];
  // A hashtag starts a word: `#` at the start or after whitespace or an
  // opening bracket, so a URL fragment (example.com/#top) is not one.
  const re = /(^|[\s([{])#([\p{L}\p{N}_]+)/gu;
  for (const match of text.matchAll(re)) {
    const tag = match[2].toLowerCase();
    if (/^\d+$/.test(tag)) continue; // "#1" is a number, not a hashtag
    if (seen.has(tag)) continue;
    seen.add(tag);
    out.push(["t", tag]);
  }
  return out;
}

/** The thread root an event belongs to, from its NIP-10 tags. */
export function rootOf(ev: ThreadEventRef): {
  id: string;
  relay: string;
  pubkey?: string;
} {
  const eTags = ev.tags.filter((t) => t[0] === "e" && HEX_64_RE.test(t[1] || ""));
  const marked = eTags.find((t) => t[3] === "root");
  // Deprecated positional form: the first e tag is the root.
  const root = marked ?? (eTags.length > 0 && !eTags.some((t) => t[3]) ? eTags[0] : undefined);
  if (!root) {
    return { id: ev.id, relay: isRelayHint(ev.relay) ? ev.relay : "", pubkey: ev.pubkey };
  }
  return {
    id: root[1].toLowerCase(),
    relay: isRelayHint(root[2]) ? root[2] : "",
    pubkey: isPubkey(root[4]) ? root[4].toLowerCase() : undefined,
  };
}

/** The game this event's thread is about, from its `a` tag, if any. */
export function gameAddressOf(tags: string[][]): string | undefined {
  const prefix = `${GAME_KIND}:`;
  const a = tags.find(
    (t) => t[0] === "a" && t[1]?.startsWith(prefix) && t[1].includes(`:${GAME_D_TAG_PREFIX}`),
  );
  return a?.[1];
}

/** The game id inside a game address (`<kind>:<pubkey>:<prefix><gameId>`). */
export function gameIdFromAddress(address: string | undefined): string | undefined {
  if (!address) return undefined;
  const parts = address.split(":");
  const d = parts.slice(2).join(":");
  return d.startsWith(GAME_D_TAG_PREFIX) ? d.slice(GAME_D_TAG_PREFIX.length) || undefined : undefined;
}

/**
 * Tags for a kind 1 reply to `parent`, in the thread it belongs to.
 * `relayHintFor` gives a relay for a pubkey when the event carries none.
 */
export function buildThreadReplyTags(options: {
  parent: ThreadEventRef;
  selfPubkey?: string;
  text?: string;
  gameAddress?: string;
  relayHintFor?: (pubkey: string) => string | undefined;
}): string[][] {
  const { parent, selfPubkey, text = "", relayHintFor } = options;
  const self = selfPubkey?.toLowerCase();
  const hint = (url: string | undefined, pk?: string) =>
    isRelayHint(url) ? url : pk && isRelayHint(relayHintFor?.(pk)) ? relayHintFor!(pk)! : "";

  const tags: string[][] = [];
  const parentAuthor = parent.pubkey.toLowerCase();
  const root = rootOf(parent);
  const parentIsRoot = root.id === parent.id.toLowerCase();

  // The root keeps the hint and author the parent named for it; a root the
  // parent didn't attribute is left without an author rather than guessed.
  const rootAuthor = parentIsRoot ? parentAuthor : root.pubkey;
  const rootTag = ["e", root.id, hint(root.relay || (parentIsRoot ? parent.relay : ""), rootAuthor), "root"];
  if (rootAuthor) rootTag.push(rootAuthor);
  tags.push(rootTag);
  if (!parentIsRoot) {
    tags.push(["e", parent.id.toLowerCase(), hint(parent.relay, parentAuthor), "reply", parentAuthor]);
  }

  const gameAddress = options.gameAddress ?? gameAddressOf(parent.tags);
  if (gameAddress) tags.push(["a", gameAddress]);

  // Everyone in the conversation, the parent's author first; never ourselves.
  const seen = new Set<string>(self ? [self] : []);
  const people: string[] = [];
  const addP = (pk?: string) => {
    if (!isPubkey(pk)) return;
    const key = pk.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    people.push(key);
  };
  addP(parentAuthor);
  addP(rootAuthor);
  for (const t of parent.tags) if (t[0] === "p") addP(t[1]);
  for (const pk of people) tags.push(["p", pk]);

  const topics = new Set(["wordswithzaps"]);
  tags.push(["t", "wordswithzaps"]);
  for (const t of hashtagTags(text)) {
    if (topics.has(t[1])) continue;
    topics.add(t[1]);
    tags.push(t);
  }
  tags.push([...CLIENT_TAG]);
  return tags;
}
