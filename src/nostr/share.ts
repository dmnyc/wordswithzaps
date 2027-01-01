import { readZapRequest } from "./zapRequest";
import { askAboutThread } from "../stores/threadQuestionStore";
import { assertCanWritePosts } from "../stores/anonymousStore";
import { imetaTag, type MediaAttachment } from "./moveCardPost";
import type { NDKFilter } from "@nostr-dev-kit/ndk";
import { nip19 } from "nostr-tools";
import {
  createEvent,
  fetchEvents,
  fetchUserReadRelays,
  getCurrentUser,
  getDiscoveryRelayUrls,
  publishEvent,
} from "./client";
import { GAME_D_TAG_PREFIX, GAME_KIND } from "../types/nostr";
import { writeRelayHints } from "./relayHints";
import { mentionedPubkeys } from "../utils/mentions";
import {
  buildThreadReplyTags,
  firstHint,
  gameAddressOf,
  gameIdFromAddress,
  hashtagTags,
  isComment,
  isRelayHint,
  isThreadPost,
  namedRoot,
  parentOf,
  rootOf,
  COMMENT_KIND,
  NOTE_KIND,
  THREAD_KINDS,
  threadPostKind,
  type ThreadEventRef,
} from "./threadReply";

export type ShareMode =
  | "none"
  | "public-thread"
  | "public"
  | "public-reply";

export interface GameThreadContext {
  gameId: string;
  playerOne: string;
  playerTwo?: string;
  /** The game's moves are posted as comments (see GameMeta). */
  comments?: boolean;
}

export interface AuthorLastEvent {
  eventId: string;
  createdAt: number;
}

export interface GameThreadState {
  rootEventId: string;
  rootAuthor: string;
  lastEventId: string;
  lastAuthor: string;
  lastCreatedAt: number;
  postCount: number;
  relayHint?: string;
  /** Latest known post per author (lowercase hex pubkey) in this thread. */
  lastEventByAuthor?: Record<string, AuthorLastEvent>;
  /** The players' latest comment in this thread: what the next one answers. */
  lastComment?: { eventId: string; author: string; createdAt: number };
}

export interface ThreadEventLike {
  id: string;
  pubkey: string;
  created_at?: number;
  tags: string[][];
}

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const THREAD_STORAGE_PREFIX = "wwz_game_thread_";
const THREAD_SEEN_PREFIX = "wwz_game_thread_seen_";

// --- How many posts of each game thread you've seen ---
// The thread button's badge is the posts you haven't seen: the thread's post
// count minus this. Opening the thread catches it up, and your own posts
// count as seen.
const _seenCache = new Map<string, number>();
const seenListeners = new Set<() => void>();

export function getThreadSeenCount(gameId: string | undefined): number {
  if (!gameId) return 0;
  const mem = _seenCache.get(gameId);
  if (mem !== undefined) return mem;
  let n = 0;
  try {
    n = Number(window.localStorage.getItem(`${THREAD_SEEN_PREFIX}${gameId}`)) || 0;
  } catch {
    // Ignore storage errors
  }
  _seenCache.set(gameId, n);
  return n;
}

function setThreadSeenCount(gameId: string, count: number): void {
  if (count === getThreadSeenCount(gameId)) return;
  _seenCache.set(gameId, count);
  try {
    window.localStorage.setItem(`${THREAD_SEEN_PREFIX}${gameId}`, String(count));
  } catch {
    // Ignore storage errors
  }
  seenListeners.forEach((l) => l());
}

/** You've seen the thread up to `postCount` posts. Never goes down. */
export function markThreadSeen(gameId: string | undefined, postCount: number): void {
  if (!gameId) return;
  if (postCount > getThreadSeenCount(gameId)) setThreadSeenCount(gameId, postCount);
}

/** You posted to the thread: your post is not news to you. */
function noteOwnThreadPost(gameId: string | undefined): void {
  if (!gameId) return;
  setThreadSeenCount(gameId, getThreadSeenCount(gameId) + 1);
}

export function subscribeThreadSeen(listener: () => void): () => void {
  seenListeners.add(listener);
  return () => {
    seenListeners.delete(listener);
  };
}
const _threadCache = new Map<string, GameThreadState>();

/**
 * Deterministic NIP-33 game address used as an indexed `a` tag on
 * game-thread posts so both players automatically discover the same thread.
 */
export function getGameThreadAddress(
  gameId: string,
  playerOne: string,
): string {
  return `${GAME_KIND}:${playerOne}:${GAME_D_TAG_PREFIX}${gameId}`;
}

export function decodeReplyTarget(replyTo: string): {
  eventId: string;
  author?: string;
  relayHint?: string;
} {
  const trimmed = replyTo.trim();
  if (!trimmed) {
    throw new Error("No note ID provided for reply.");
  }

  if (trimmed.startsWith("note1")) {
    const decoded = nip19.decode(trimmed);
    if (decoded.type !== "note") throw new Error("Invalid note ID.");
    return { eventId: decoded.data };
  }

  if (trimmed.startsWith("nevent1")) {
    const decoded = nip19.decode(trimmed);
    if (decoded.type !== "nevent") throw new Error("Invalid nevent ID.");
    return {
      eventId: decoded.data.id,
      author: decoded.data.author,
      relayHint: decoded.data.relays?.[0],
    };
  }

  if (HEX_64_RE.test(trimmed)) {
    return { eventId: trimmed.toLowerCase() };
  }

  throw new Error("Invalid note ID.");
}

/**
 * Resolve the canonical thread root and latest post from the posts (kind 1 and
 * kind 1111) referencing a game. Preserves external roots if Turn 1 replied to
 * an existing challenge note.
 *
 * `last*` is the post the next kind 1 turn answers, so it's always a kind 1 post
 * in the root's own thread: a kind 1 can't answer a comment (NIP-10), and a
 * winner's card posted on its own starts another thread. Those still count in
 * `postCount` and `lastEventByAuthor`.
 */
export function resolveGameThreadFromEvents(
  events: ThreadEventLike[],
): GameThreadState | null {
  const valid = events.filter(
    (ev) => typeof ev.id === "string" && ev.id.length > 0,
  );
  if (valid.length === 0) return null;

  const byId = new Map<string, ThreadEventLike>();
  for (const ev of valid) {
    if (!byId.has(ev.id)) {
      byId.set(ev.id, ev);
    }
  }

  // Compute causal reply depth within the discovered thread so parent/child
  // ordering holds even when two posts share a unix second or devices have
  // slight clock skew.
  const depthMemo = new Map<string, number>();
  const getParentId = (ev: ThreadEventLike): string | undefined => {
    const answered = isComment(ev.tags)
      ? parentOf(ev.tags)?.id
      : ev.tags.find((t) => t[0] === "e" && t[3] === "reply" && t[1])?.[1];
    if (answered && byId.has(answered)) return answered;
    const root = namedRoot(ev.tags);
    if (root && byId.has(root.id)) return root.id;
    return undefined;
  };
  const getDepth = (id: string, visiting = new Set<string>()): number => {
    const cached = depthMemo.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const ev = byId.get(id);
    const parentId = ev ? getParentId(ev) : undefined;
    const depth = parentId ? getDepth(parentId, visiting) + 1 : 0;
    depthMemo.set(id, depth);
    return depth;
  };

  const sorted = Array.from(byId.values()).sort((a, b) => {
    const dd = getDepth(a.id) - getDepth(b.id);
    if (dd !== 0) return dd;
    const dt = (a.created_at || 0) - (b.created_at || 0);
    return dt !== 0 ? dt : a.id.localeCompare(b.id);
  });

  const lastEventByAuthor: Record<string, AuthorLastEvent> = {};
  for (const ev of sorted) {
    if (ev.pubkey) {
      lastEventByAuthor[ev.pubkey.toLowerCase()] = {
        eventId: ev.id,
        createdAt: ev.created_at || 0,
      };
    }
  }

  // The root: the post the earliest one answers, when that isn't one of these
  // (an outside challenge, or one that wasn't found); else the earliest
  // top-level post; else whatever the earliest post names.
  const earliestRoot = namedRoot(sorted[0].tags);
  const outsideRoot = earliestRoot && !byId.has(earliestRoot.id) ? earliestRoot : undefined;
  const rootEvent = outsideRoot
    ? undefined
    : (sorted.find((ev) => !namedRoot(ev.tags) && !isComment(ev.tags)) ??
      (earliestRoot ? byId.get(earliestRoot.id) : undefined));
  const rootEventId = outsideRoot?.id ?? rootEvent?.id ?? sorted[0].id;
  const rootAuthor = outsideRoot
    ? outsideRoot.pubkey || ""
    : rootEvent?.pubkey || sorted[0].pubkey || "";
  if (outsideRoot?.pubkey && !lastEventByAuthor[outsideRoot.pubkey]) {
    lastEventByAuthor[outsideRoot.pubkey] = { eventId: outsideRoot.id, createdAt: 0 };
  }

  const chain = sorted.filter((ev) => continuesThread(ev, rootEventId));
  const latest = chain[chain.length - 1];
  return {
    rootEventId,
    rootAuthor,
    // Only comments so far: the next kind 1 answers the root itself.
    lastEventId: latest?.id ?? rootEventId,
    lastAuthor: latest?.pubkey ?? rootAuthor,
    lastCreatedAt: latest?.created_at || 0,
    postCount: sorted.length,
    ...lastCommentIn(sorted, rootEventId),
    ...(outsideRoot && { relayHint: outsideRoot.relay || undefined }),
    lastEventByAuthor:
      Object.keys(lastEventByAuthor).length > 0 ? lastEventByAuthor : undefined,
  };
}

/** The last of these posts that is a comment in the thread of `rootEventId`. */
function lastCommentIn(
  posts: ThreadEventLike[],
  rootEventId: string,
): Pick<GameThreadState, "lastComment"> {
  const last = posts
    .filter((ev) => isComment(ev.tags) && namedRoot(ev.tags)?.id === rootEventId)
    .pop();
  return last
    ? { lastComment: { eventId: last.id, author: last.pubkey, createdAt: last.created_at || 0 } }
    : {};
}

/** The later of what two looks at the same thread found. */
function laterComment(
  a: GameThreadState["lastComment"],
  b: GameThreadState["lastComment"],
): Pick<GameThreadState, "lastComment"> {
  const last = a && b ? (b.createdAt >= a.createdAt ? b : a) : (a ?? b);
  return last ? { lastComment: last } : {};
}

/** Can the next kind 1 turn answer this post, in the thread of `rootEventId`? */
function continuesThread(ev: { id: string; tags: string[][] }, rootEventId: string): boolean {
  if (isComment(ev.tags)) return false;
  return ev.id === rootEventId || namedRoot(ev.tags)?.id === rootEventId;
}

function mergeLastEventByAuthor(
  a?: Record<string, AuthorLastEvent>,
  b?: Record<string, AuthorLastEvent>,
): Record<string, AuthorLastEvent> | undefined {
  if (!a && !b) return undefined;
  const merged: Record<string, AuthorLastEvent> = {};
  for (const [pk, entry] of Object.entries(a || {})) {
    if (pk && entry?.eventId) merged[pk.toLowerCase()] = entry;
  }
  for (const [pk, entry] of Object.entries(b || {})) {
    if (!pk || !entry?.eventId) continue;
    const key = pk.toLowerCase();
    const existing = merged[key];
    if (!existing || entry.createdAt >= existing.createdAt) {
      merged[key] = entry;
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function authorMapFromThread(
  state: GameThreadState | null | undefined,
): Record<string, AuthorLastEvent> | undefined {
  if (!state) return undefined;
  let map = mergeLastEventByAuthor(undefined, state.lastEventByAuthor);
  if (state.rootAuthor && state.rootEventId) {
    const key = state.rootAuthor.toLowerCase();
    if (!map?.[key]) {
      map = mergeLastEventByAuthor(map, {
        [key]: { eventId: state.rootEventId, createdAt: 0 },
      });
    }
  }
  if (state.lastAuthor && state.lastEventId) {
    const key = state.lastAuthor.toLowerCase();
    map = mergeLastEventByAuthor(map, {
      [key]: { eventId: state.lastEventId, createdAt: state.lastCreatedAt || 0 },
    });
  }
  return map;
}

function getAuthorLastEvent(
  thread: GameThreadState,
  pubkey: string,
): AuthorLastEvent | undefined {
  const key = pubkey.toLowerCase();
  const tracked = thread.lastEventByAuthor?.[key];
  if (tracked?.eventId) return tracked;
  if (thread.lastAuthor?.toLowerCase() === key && thread.lastEventId) {
    return { eventId: thread.lastEventId, createdAt: thread.lastCreatedAt || 0 };
  }
  if (thread.rootAuthor?.toLowerCase() === key && thread.rootEventId) {
    return { eventId: thread.rootEventId, createdAt: 0 };
  }
  return undefined;
}

/**
 * Latest post ID by `pubkey` in a game's public thread, if known.
 */
export function getLastAuthorEventId(
  thread: GameThreadState | null | undefined,
  pubkey: string | null | undefined,
): string | undefined {
  if (!thread || !pubkey) return undefined;
  return getAuthorLastEvent(thread, pubkey)?.eventId;
}

/**
 * Return the opponent's latest thread note ID only when it is "fresh":
 * - the opponent has posted in this thread,
 * - we haven't already zapped that note, and
 * - we haven't already posted a newer note in the thread since theirs.
 *
 * Otherwise returns `undefined` so gameplay zaps fall back to a profile zap
 * instead of stacking multiple later turns onto one old opponent note.
 */
export function getFreshOpponentZapTarget(options: {
  thread: GameThreadState | null | undefined;
  opponentPubkey: string | null | undefined;
  myPubkey?: string | null;
  alreadyZappedEventIds?:
    | Readonly<Record<string, number>>
    | ReadonlySet<string>
    | null;
}): string | undefined {
  const { thread, opponentPubkey, myPubkey, alreadyZappedEventIds } = options;
  if (!thread || !opponentPubkey) return undefined;

  const opp = getAuthorLastEvent(thread, opponentPubkey);
  if (!opp) return undefined;

  if (alreadyZappedEventIds) {
    const alreadyZapped =
      alreadyZappedEventIds instanceof Set
        ? alreadyZappedEventIds.has(opp.eventId)
        : ((alreadyZappedEventIds as Readonly<Record<string, number>>)[opp.eventId] ?? 0) > 0;
    if (alreadyZapped) return undefined;
  }

  if (myPubkey) {
    const oppKey = opponentPubkey.toLowerCase();
    const myKey = myPubkey.toLowerCase();
    if (oppKey !== myKey) {
      const mine = getAuthorLastEvent(thread, myPubkey);
      if (mine && mine.eventId !== opp.eventId) {
        if (mine.createdAt > opp.createdAt) return undefined;
        if (
          mine.createdAt === opp.createdAt &&
          thread.lastAuthor?.toLowerCase() === myKey
        ) {
          return undefined;
        }
      }
    }
  }

  return opp.eventId;
}

/**
 * Build NIP-10 compliant kind 1 tags for game-thread posts, standalone posts,
 * or explicit replies.
 */
export function buildGameThreadTags(options: {
  gameAddress?: string;
  recipientPubkey?: string;
  thread?: GameThreadState | null;
  explicitReplyTo?: {
    eventId: string;
    author?: string;
    relayHint?: string;
  } | null;
  /** The poster, who is never p-tagged in their own post. */
  selfPubkey?: string;
  /** The post's text, for its hashtags. */
  text?: string;
  /** An author's write relay (see relayHints.ts), the first choice of hint. */
  relayHintFor?: (pubkey: string) => string | undefined;
}): string[][] {
  const { gameAddress, recipientPubkey, thread, explicitReplyTo, selfPubkey, text, relayHintFor } =
    options;
  const writeRelay = (pk?: string) => (pk && HEX_64_RE.test(pk) ? relayHintFor?.(pk) : undefined);
  const tags: string[][] = [];
  const pSet = new Set<string>();
  const self = selfPubkey?.toLowerCase();

  const addPubkey = (pk?: string) => {
    if (pk && HEX_64_RE.test(pk) && pk.toLowerCase() !== self) {
      pSet.add(pk.toLowerCase());
    }
  };
  // Relay hints are public wss:// URLs or nothing. A note's hint is its
  // author's write relay; the thread's root keeps the hint it already has.
  if (explicitReplyTo) {
    const eTag = [
      "e",
      explicitReplyTo.eventId,
      firstHint(writeRelay(explicitReplyTo.author), explicitReplyTo.relayHint),
      "root",
    ];
    if (explicitReplyTo.author && HEX_64_RE.test(explicitReplyTo.author)) {
      eTag.push(explicitReplyTo.author.toLowerCase());
    }
    tags.push(eTag);
    addPubkey(explicitReplyTo.author);
  } else if (thread) {
    const rootTag = [
      "e",
      thread.rootEventId,
      firstHint(thread.relayHint, writeRelay(thread.rootAuthor)),
      "root",
    ];
    if (thread.rootAuthor && HEX_64_RE.test(thread.rootAuthor)) {
      rootTag.push(thread.rootAuthor.toLowerCase());
    }
    tags.push(rootTag);
    addPubkey(thread.rootAuthor);

    if (thread.lastEventId && thread.lastEventId !== thread.rootEventId) {
      const replyTag = [
        "e",
        thread.lastEventId,
        firstHint(writeRelay(thread.lastAuthor), thread.relayHint),
        "reply",
      ];
      if (thread.lastAuthor && HEX_64_RE.test(thread.lastAuthor)) {
        replyTag.push(thread.lastAuthor.toLowerCase());
      }
      tags.push(replyTag);
      addPubkey(thread.lastAuthor);
    }
  }

  if (gameAddress) {
    tags.push(["a", gameAddress]);
  }

  addPubkey(recipientPubkey);
  // Everyone @mentioned in the text, so the mention reaches them.
  for (const pk of mentionedPubkeys(text || "")) addPubkey(pk);
  for (const pk of pSet) {
    tags.push(["p", pk]);
  }

  tags.push(["t", "wordswithzaps"]);
  for (const t of hashtagTags(text || "")) {
    if (t[1] !== "wordswithzaps") tags.push(t);
  }
  tags.push(["client", "Words With Zaps"]);

  return tags;
}

export function getCachedGameThread(gameId: string): GameThreadState | null {
  if (!gameId) return null;
  const mem = _threadCache.get(gameId);
  if (mem) return mem;

  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`${THREAD_STORAGE_PREFIX}${gameId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameThreadState;
    if (parsed && parsed.rootEventId && parsed.lastEventId) {
      _threadCache.set(gameId, parsed);
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function saveGameThreadCache(gameId: string, state: GameThreadState): void {
  if (!gameId) return;
  _threadCache.set(gameId, state);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      `${THREAD_STORAGE_PREFIX}${gameId}`,
      JSON.stringify(state),
    );
  } catch {
    // Ignore storage errors
  }
}

export function clearGameThreadCache(gameId?: string): void {
  if (gameId) {
    _threadCache.delete(gameId);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(`${THREAD_STORAGE_PREFIX}${gameId}`);
      } catch {
        // Ignore storage errors
      }
    }
    return;
  }
  _threadCache.clear();
}

function mergeThreadStates(
  cached: GameThreadState | null,
  fromRelays: GameThreadState | null,
): GameThreadState | null {
  if (!cached) return fromRelays;
  if (!fromRelays) return cached;

  const lastEventByAuthor = mergeLastEventByAuthor(
    authorMapFromThread(cached),
    authorMapFromThread(fromRelays),
  );

  // Two threads (both players started one, or a card posted on its own was
  // taken for the thread): the one with more posts, never a mix of the two.
  if (fromRelays.rootEventId !== cached.rootEventId) {
    const kept = fromRelays.postCount >= cached.postCount ? fromRelays : cached;
    return { ...kept, lastEventByAuthor };
  }

  const lastComment = laterComment(cached.lastComment, fromRelays.lastComment);

  // Prefer relay state if it has at least as recent a post, otherwise keep cached latest
  if (fromRelays.lastCreatedAt >= cached.lastCreatedAt) {
    return {
      ...fromRelays,
      ...lastComment,
      postCount: Math.max(fromRelays.postCount, cached.postCount),
      lastEventByAuthor,
    };
  }
  return {
    ...cached,
    ...lastComment,
    rootEventId: fromRelays.rootEventId || cached.rootEventId,
    rootAuthor: fromRelays.rootAuthor || cached.rootAuthor,
    postCount: Math.max(fromRelays.postCount, cached.postCount),
    lastEventByAuthor,
  };
}

/** This many relays must say "nothing here" before a game counts as having no thread. */
const SURE_RELAYS = 2;

/**
 * Ask again when nothing came back, giving every relay time to answer. `sure`:
 * enough of them looked, so an empty answer isn't just a bad connection.
 */
async function askEveryRelay(
  filter: Parameters<typeof fetchEvents>[0],
  relayUrls: string[],
): Promise<{ events: Awaited<ReturnType<typeof fetchEvents>>; sure: boolean }> {
  let answered = 0;
  const events = await fetchEvents(filter, {
    relayUrls,
    timeoutMs: 6000,
    waitForAllRelays: true,
    graceAfterFirstAnswerMs: 2500,
    onAnswered: (urls) => (answered = urls.size),
  });
  return { events, sure: events.length > 0 || answered >= SURE_RELAYS };
}

/**
 * Discover the existing thread for a game from relays (merged with local cache).
 */
export async function fetchGameThread(
  context: GameThreadContext,
): Promise<GameThreadState | null> {
  return (await lookForThread(context)).thread;
}

/** The players' comments that name this game. */
const commentsOf = (gameAddress: string, authors: string[], limit: number): NDKFilter => ({
  kinds: [COMMENT_KIND as number],
  authors,
  "#q": [gameAddress],
  limit,
});

/**
 * Tags for the players' next comment in a thread: on their latest one that was
 * found, or on the post that started it.
 */
function buildCommentTags(options: {
  thread: GameThreadState;
  gameAddress?: string;
  recipientPubkey?: string;
  selfPubkey?: string;
  text: string;
  relayHintFor: (pubkey: string) => string | undefined;
}): string[][] {
  const { thread, recipientPubkey, ...rest } = options;
  const { rootEventId, rootAuthor, lastComment, relayHint } = thread;
  const known = HEX_64_RE.test(rootAuthor) ? [rootAuthor.toLowerCase()] : [];
  return buildThreadReplyTags({
    ...rest,
    comments: true,
    fallbackHint: relayHint,
    parent: lastComment
      ? {
          id: lastComment.eventId,
          pubkey: lastComment.author,
          tags: [
            ["E", rootEventId, relayHint ?? "", ...known],
            ["K", String(NOTE_KIND)],
            ...known.map((pk) => ["P", pk]),
            ...(recipientPubkey ? [["p", recipientPubkey]] : []),
          ],
        }
      : {
          id: rootEventId,
          pubkey: rootAuthor,
          relay: relayHint,
          tags: recipientPubkey ? [["p", recipientPubkey]] : [],
        },
  });
}

/**
 * `thorough` waits for every relay: before posting, so a slow one holding the
 * thread doesn't lead to a second thread. `sure` is false when nothing was found
 * but too few relays answered to say there is no thread.
 */
async function lookForThread(
  context: GameThreadContext,
  { thorough = false }: { thorough?: boolean } = {},
): Promise<{ thread: GameThreadState | null; sure: boolean }> {
  if (!context.gameId || !context.playerOne) return { thread: null, sure: true };

  const cached = getCachedGameThread(context.gameId);
  const gameAddress = getGameThreadAddress(context.gameId, context.playerOne);
  const authors = Array.from(
    new Set([context.playerOne, context.playerTwo].filter(Boolean) as string[]),
  );

  try {
    const relayUrls = await getDiscoveryRelayUrls(authors);
    const filter = { kinds: THREAD_KINDS, authors, "#a": [gameAddress], limit: 50 };
    const look = async (f: NDKFilter) =>
      thorough
        ? askEveryRelay(f, relayUrls)
        : { events: await fetchEvents(f, { relayUrls, timeoutMs: 5000 }), sure: false };
    const [named, comments] = await Promise.all([
      look(filter),
      context.comments ? look(commentsOf(gameAddress, authors, 50)) : null,
    ]);
    const events = [...named.events, ...(comments?.events ?? [])];
    const sure = named.sure && (comments?.sure ?? true);

    const fromRelays = resolveGameThreadFromEvents(
      events.filter(isThreadPost).map((ev) => ({
        id: ev.id,
        pubkey: ev.pubkey,
        created_at: ev.created_at,
        tags: ev.tags,
      })),
    );

    const merged = mergeThreadStates(cached, fromRelays);
    if (merged) {
      saveGameThreadCache(context.gameId, merged);
    }
    return { thread: merged, sure: sure || Boolean(merged) };
  } catch {
    return { thread: cached, sure: Boolean(cached) };
  }
}

/**
 * The thread to post in, or null to start one. When nothing was found and too
 * few relays answered to be sure, the player decides: starting a second thread
 * splits the game's conversation, and puts another post in people's feeds.
 */
async function threadToPostIn(context: GameThreadContext): Promise<GameThreadState | null> {
  for (;;) {
    const { thread, sure } = await lookForThread(context, { thorough: true });
    if (thread || sure) return thread;
    const answer = await askAboutThread();
    if (answer === "new") return null;
    if (answer === "cancel") throw new Error("Nothing was posted.");
  }
}

/**
 * Publish a message to Nostr using one of the supported share modes.
 */
export async function publishShareMessage(options: {
  text: string;
  shareMode:
    | "public-thread"
    | "public"
    | "public-reply";
  recipientPubkey: string;
  replyTo?: string;
  gameContext?: GameThreadContext;
  gameThread?: GameThreadState | null;
  /** Always a kind 1 post, so it alerts them in every app. */
  nudge?: boolean;
  /** Images already linked in `text`, each described with a NIP-92 imeta tag. */
  media?: MediaAttachment | MediaAttachment[] | null;
}): Promise<{
  eventId?: string;
  thread?: GameThreadState | null;
  /** Relays that accepted the post. */
  relays?: string[];
  /** The post's tags, for showing it before the relays return it. */
  tags?: string[][];
}> {
  const { text, shareMode, recipientPubkey, replyTo, gameContext, gameThread } =
    options;
  const withMedia = (tags: string[][]) => [...tags, ...[options.media ?? []].flat().map(imetaTag)];
  const selfPubkey = getCurrentUser()?.pubkey;

  const recipientReadRelays = recipientPubkey
    ? await fetchUserReadRelays(recipientPubkey).catch(() => [])
    : [];

  const gameAddress =
    gameContext?.gameId && gameContext?.playerOne
      ? getGameThreadAddress(gameContext.gameId, gameContext.playerOne)
      : undefined;

  if (shareMode === "public-thread") {
    let activeThread = gameThread ?? null;
    if (!activeThread && gameContext) {
      activeThread = await threadToPostIn(gameContext);
    } else if (gameContext?.comments && !options.nudge) {
      // Their last comment may have gone out after the move it's about, so look
      // again: answering an older one splits the thread in other apps.
      activeThread = (await fetchGameThread(gameContext)) ?? activeThread;
    }

    // The first post is always kind 1: a comment needs something to answer.
    const comment = Boolean(gameContext?.comments && activeThread && !options.nudge);
    const relayHintFor = await writeRelayHints([
      activeThread?.rootAuthor,
      comment ? activeThread?.lastComment?.author : activeThread?.lastAuthor,
    ]);
    // In a game that uses comments, a nudge answers the first post, and nothing
    // stacks on it.
    const answered =
      activeThread && gameContext?.comments && options.nudge
        ? { ...activeThread, lastEventId: activeThread.rootEventId }
        : activeThread;
    const tags =
      comment && activeThread
        ? buildCommentTags({
            thread: activeThread,
            gameAddress,
            recipientPubkey,
            selfPubkey,
            text,
            relayHintFor,
          })
        : buildGameThreadTags({
            gameAddress,
            recipientPubkey,
            thread: answered,
            selfPubkey,
            text,
            relayHintFor,
          });
    const event = createEvent(comment ? COMMENT_KIND : NOTE_KIND, text, withMedia(tags));
    const confirmedRelays = await publishEvent(event, {
      additionalRelays: recipientReadRelays,
    });

    const author = event.pubkey || getCurrentUser()?.pubkey || "";
    const createdAt = event.created_at || Math.floor(Date.now() / 1000);
    const relayHint =
      activeThread?.relayHint || Array.from(confirmedRelays)[0]?.url;

    let updatedThread: GameThreadState | null = activeThread;
    if (event.id) {
      const nextByAuthor = mergeLastEventByAuthor(
        authorMapFromThread(activeThread),
        author ? { [author.toLowerCase()]: { eventId: event.id, createdAt } } : undefined,
      );
      updatedThread = activeThread
        ? {
            ...activeThread,
            ...(comment
              ? { lastComment: { eventId: event.id, author, createdAt } }
              : { lastEventId: event.id, lastAuthor: author, lastCreatedAt: createdAt }),
            postCount: activeThread.postCount + 1,
            relayHint,
            lastEventByAuthor: nextByAuthor,
          }
        : {
            rootEventId: event.id,
            rootAuthor: author,
            lastEventId: event.id,
            lastAuthor: author,
            lastCreatedAt: createdAt,
            postCount: 1,
            relayHint,
            lastEventByAuthor: nextByAuthor,
          };
      if (gameContext?.gameId) {
        saveGameThreadCache(gameContext.gameId, updatedThread);
        noteOwnThreadPost(gameContext.gameId);
      }
    }

    return {
      eventId: event.id,
      thread: updatedThread,
      relays: Array.from(confirmedRelays).map((r) => r.url),
      tags: event.tags,
    };
  }

  if (shareMode === "public") {
    const tags = buildGameThreadTags({
      gameAddress,
      recipientPubkey,
      thread: null,
      selfPubkey,
      text,
    });
    const event = createEvent(1, text, withMedia(tags));
    const confirmedRelays = await publishEvent(event, {
      additionalRelays: recipientReadRelays,
    });

    // It shows in the game's thread too, but as a post of its own: a known
    // thread keeps its place, and a game without one starts here.
    let updatedThread: GameThreadState | null = null;
    if (event.id && gameContext?.gameId) {
      const author = event.pubkey || getCurrentUser()?.pubkey || "";
      const createdAt = event.created_at || Math.floor(Date.now() / 1000);
      const known = getCachedGameThread(gameContext.gameId) ?? gameThread;
      const mine = author
        ? { [author.toLowerCase()]: { eventId: event.id, createdAt } }
        : undefined;
      updatedThread = known
        ? {
            ...known,
            postCount: known.postCount + 1,
            lastEventByAuthor: mergeLastEventByAuthor(authorMapFromThread(known), mine),
          }
        : {
            rootEventId: event.id,
            rootAuthor: author,
            lastEventId: event.id,
            lastAuthor: author,
            lastCreatedAt: createdAt,
            postCount: 1,
            relayHint: Array.from(confirmedRelays)[0]?.url,
            lastEventByAuthor: mine,
          };
      saveGameThreadCache(gameContext.gameId, updatedThread);
      noteOwnThreadPost(gameContext.gameId);
    }

    return {
      eventId: event.id,
      thread: updatedThread,
      relays: Array.from(confirmedRelays).map((r) => r.url),
    };
  }

  if (shareMode === "public-reply") {
    const target = decodeReplyTarget(replyTo || "");
    const tags = buildGameThreadTags({
      gameAddress,
      recipientPubkey,
      explicitReplyTo: target,
      selfPubkey,
      text,
      relayHintFor: await writeRelayHints([target?.author]),
    });
    const replyEvent = createEvent(1, text, withMedia(tags));
    const confirmedRelays = await publishEvent(replyEvent, {
      additionalRelays: recipientReadRelays,
    });

    // Record this external root + reply in the game thread cache so future turns continue it
    if (replyEvent.id && gameContext?.gameId) {
      const author = replyEvent.pubkey || getCurrentUser()?.pubkey || "";
      const createdAt = replyEvent.created_at || Math.floor(Date.now() / 1000);
      const existing = getCachedGameThread(gameContext.gameId);
      let nextByAuthor = authorMapFromThread(existing);
      if (target.author) {
        nextByAuthor = mergeLastEventByAuthor(nextByAuthor, {
          [target.author.toLowerCase()]: { eventId: target.eventId, createdAt: 0 },
        });
      }
      if (author) {
        nextByAuthor = mergeLastEventByAuthor(nextByAuthor, {
          [author.toLowerCase()]: { eventId: replyEvent.id, createdAt },
        });
      }
      saveGameThreadCache(gameContext.gameId, {
        rootEventId: target.eventId,
        rootAuthor: target.author || "",
        lastEventId: replyEvent.id,
        lastAuthor: author,
        lastCreatedAt: createdAt,
        postCount: (existing?.postCount || 0) + 1,
        relayHint: target.relayHint || Array.from(confirmedRelays)[0]?.url,
        lastEventByAuthor: nextByAuthor,
      });
      noteOwnThreadPost(gameContext.gameId);
    }

    return {
      eventId: replyEvent.id,
      relays: Array.from(confirmedRelays).map((r) => r.url),
    };
  }

  return {};
}

export interface GameThreadPost {
  id: string;
  pubkey: string;
  content: string;
  created_at: number;
  tags: string[][];
  /** Relay URL where this post was seen, if it is a public wss:// hint. */
  relay?: string;
  /** Stringified raw Nostr event for NIP-18 kind 6 reposts. */
  rawEvent?: string;
}

/**
 * Load every post in a game's public thread: the players' own `a`-tagged game
 * posts, the root post (which may be an external note the game replied to),
 * and replies from anyone to that root, as kind 1 posts or comments. A
 * winner's card posted on its own brings its replies along. Sorted oldest first.
 */
export async function fetchGameThreadPosts(
  context: GameThreadContext,
  thread: GameThreadState | null,
): Promise<{
  posts: GameThreadPost[];
  thread: GameThreadState | null;
  /** Nothing came back, but there is a thread, or too few relays answered to say. */
  missing: boolean;
}> {
  const gameAddress = getGameThreadAddress(context.gameId, context.playerOne);
  const authors = Array.from(
    new Set([context.playerOne, context.playerTwo].filter(Boolean) as string[]),
  );
  const discovery = await getDiscoveryRelayUrls(authors).catch(() => []);
  const relayUrls = thread?.relayHint
    ? [...discovery, thread.relayHint]
    : discovery;
  const opts = { relayUrls, timeoutMs: 6000 };

  const gameFilter = { kinds: THREAD_KINDS, authors, "#a": [gameAddress], limit: 100 };
  const fetchRootAndReplies = async (...rootIds: string[]) =>
    Promise.all([
      fetchEvents({ ids: rootIds, limit: rootIds.length }, opts),
      fetchEvents({ kinds: THREAD_KINDS, "#e": rootIds, limit: 200 }, opts),
      // A comment on a comment names the root only in its uppercase tag.
      fetchEvents({ kinds: [COMMENT_KIND], "#E": rootIds, limit: 200 } as NDKFilter, opts),
    ]).then((found) => found.flat());

  const findGamePosts = async () =>
    (
      await Promise.all([
        fetchEvents(gameFilter, opts),
        context.comments ? fetchEvents(commentsOf(gameAddress, authors, 100), opts) : [],
      ])
    ).flat();

  const [firstPosts, threadPosts] = await Promise.all([
    findGamePosts(),
    thread?.rootEventId
      ? fetchRootAndReplies(thread.rootEventId)
      : Promise.resolve([]),
  ]);

  let gamePosts = firstPosts;
  let missing = false;
  const retried = firstPosts.length === 0 && threadPosts.length === 0;
  if (retried) {
    const again = await askEveryRelay(gameFilter, relayUrls);
    gamePosts = again.events;
    missing = gamePosts.length === 0 && (!again.sure || Boolean(thread?.rootEventId));
  }

  // The thread root may only be known once the game posts are in.
  let resolved = mergeThreadStates(
    thread,
    resolveGameThreadFromEvents(
      gamePosts.filter(isThreadPost).map((ev) => ({
        id: ev.id,
        pubkey: ev.pubkey,
        created_at: ev.created_at,
        tags: ev.tags,
      })),
    ),
  );
  const roots = new Set<string>();
  if (
    resolved?.rootEventId &&
    gamePosts.length > 0 &&
    (retried || resolved.rootEventId !== thread?.rootEventId)
  ) {
    roots.add(resolved.rootEventId);
  }
  // Other top-level posts by the players, such as a winner's card.
  for (const ev of gamePosts) {
    if (ev.id && ev.kind === NOTE_KIND && !namedRoot(ev.tags) && ev.id !== resolved?.rootEventId) {
      roots.add(ev.id);
    }
  }
  const extra = roots.size > 0 ? await fetchRootAndReplies(...roots) : [];

  const byId = new Map<string, GameThreadPost>();
  for (const ev of [...gamePosts, ...threadPosts, ...extra]) {
    if (!ev.id || !isThreadPost(ev) || byId.has(ev.id)) continue;
    const relayUrl = ev.relay?.url;
    let rawEvent: string | undefined;
    try {
      if (typeof ev.rawEvent === "function") {
        rawEvent = JSON.stringify(ev.rawEvent());
      }
    } catch {
      // Optional for NIP-18 content
    }
    byId.set(ev.id, {
      id: ev.id,
      pubkey: ev.pubkey,
      content: ev.content,
      created_at: ev.created_at ?? 0,
      tags: ev.tags,
      relay: isRelayHint(relayUrl) ? relayUrl : undefined,
      rawEvent,
    });
  }
  const posts = Array.from(byId.values()).sort(
    (a, b) => a.created_at - b.created_at,
  );

  if (resolved && context.gameId) {
    // Keep the cached "last post" current so new replies chain correctly.
    // Only the players' posts count, so a stranger's reply never becomes the
    // parent (and a tagged recipient) of the next turn post.
    const playerPosts = posts.filter((p) => authors.includes(p.pubkey));
    const playerLastMap: Record<string, AuthorLastEvent> = {};
    for (const p of playerPosts) {
      if (p.pubkey) {
        playerLastMap[p.pubkey.toLowerCase()] = {
          eventId: p.id,
          createdAt: p.created_at,
        };
      }
    }
    const lastEventByAuthor = mergeLastEventByAuthor(
      authorMapFromThread(resolved),
      playerLastMap,
    );
    const { rootEventId } = resolved;
    const last = playerPosts.filter((p) => continuesThread(p, rootEventId)).pop();
    const { lastComment } = lastCommentIn(playerPosts, rootEventId);
    resolved = { ...resolved, ...laterComment(resolved.lastComment, lastComment) };
    if (last && last.created_at >= resolved.lastCreatedAt) {
      resolved = {
        ...resolved,
        lastEventId: last.id,
        lastAuthor: last.pubkey,
        lastCreatedAt: last.created_at,
      };
    }
    resolved = {
      ...resolved,
      // The unread badge counts from this, and fetchGameThread only sees the
      // players' posts. Counting strangers here would hide later moves.
      postCount: Math.max(resolved.postCount, playerPosts.length),
      lastEventByAuthor: lastEventByAuthor ?? resolved.lastEventByAuthor,
    };
    saveGameThreadCache(context.gameId, resolved);
  }

  return { posts, thread: resolved, missing };
}

/**
 * The game a thread root belongs to, from the threads this device has seen
 * (each game's thread is cached under its game id).
 */
export function findGameIdForThreadRoot(rootEventId: string): string | undefined {
  const target = rootEventId.toLowerCase();
  for (const [gameId, state] of _threadCache) {
    if (state.rootEventId.toLowerCase() === target) return gameId;
  }
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(THREAD_STORAGE_PREFIX)) continue;
      const gameId = key.slice(THREAD_STORAGE_PREFIX.length);
      const state = getCachedGameThread(gameId);
      if (state?.rootEventId.toLowerCase() === target) return gameId;
    }
  } catch {
    // storage unavailable
  }
  return undefined;
}

/**
 * Reply to one post in a game thread (or any post that mentions the player), in
 * that post's own kind: tags with hints and authors, the game's `a` tag when known, and
 * everyone in the conversation but the replier p-tagged. Keeps the game's
 * thread cache current so the next turn post continues the same thread.
 */
export async function publishThreadReply(options: {
  text: string;
  parent: ThreadEventRef;
  gameId?: string;
  gameAddress?: string;
  /** The game's moves are posted as comments. */
  comments?: boolean;
  /** Images already linked in `text`. */
  media?: MediaAttachment[];
}): Promise<{ eventId?: string; relays: string[]; tags: string[][] }> {
  const { text, parent } = options;
  const self = getCurrentUser()?.pubkey;
  assertCanWritePosts(self);
  const gameAddress = options.gameAddress ?? gameAddressOf(parent.tags);
  const gameId =
    options.gameId ?? gameIdFromAddress(gameAddress) ?? findGameIdForThreadRoot(rootOf(parent).id);
  const cached = gameId ? getCachedGameThread(gameId) : null;
  const relayHintFor = await writeRelayHints([parent.pubkey, rootOf(parent).pubkey]);
  const tags = buildThreadReplyTags({
    parent,
    selfPubkey: self,
    text,
    gameAddress,
    comments: options.comments,
    relayHintFor,
    fallbackHint: cached?.relayHint,
  });
  tags.push(...(options.media ?? []).map(imetaTag));

  const recipients = Array.from(
    new Set(tags.filter((t) => t[0] === "p").map((t) => t[1])),
  );
  const readRelays = (
    await Promise.all(recipients.slice(0, 5).map((pk) => fetchUserReadRelays(pk).catch(() => [])))
  ).flat();

  const event = createEvent(threadPostKind(tags), text, tags);
  const confirmed = await publishEvent(event, { additionalRelays: readRelays });
  const relays = Array.from(confirmed).map((r) => r.url);

  if (event.id && gameId) {
    const root = rootOf(parent);
    const author = event.pubkey || self || "";
    const createdAt = event.created_at || Math.floor(Date.now() / 1000);
    let nextByAuthor = authorMapFromThread(cached);
    if (parent.pubkey && parent.id) {
      nextByAuthor = mergeLastEventByAuthor(nextByAuthor, {
        [parent.pubkey.toLowerCase()]: { eventId: parent.id, createdAt: 0 },
      });
    }
    if (author) {
      nextByAuthor = mergeLastEventByAuthor(nextByAuthor, {
        [author.toLowerCase()]: { eventId: event.id, createdAt },
      });
    }
    const thread = {
      rootEventId: cached?.rootEventId || root.id,
      rootAuthor: cached?.rootAuthor || root.pubkey || parent.pubkey,
    };
    // A comment, or a reply under another post of the game, isn't a post the
    // next turn can answer.
    const last = continuesThread({ id: event.id, tags }, thread.rootEventId)
      ? { lastEventId: event.id, lastAuthor: author, lastCreatedAt: createdAt }
      : {
          lastEventId: cached?.lastEventId ?? thread.rootEventId,
          lastAuthor: cached?.lastAuthor ?? thread.rootAuthor,
          lastCreatedAt: cached?.lastCreatedAt ?? 0,
        };
    saveGameThreadCache(gameId, {
      ...thread,
      ...last,
      ...(isComment(tags) && root.id === thread.rootEventId
        ? { lastComment: { eventId: event.id, author, createdAt } }
        : cached?.lastComment && { lastComment: cached.lastComment }),
      postCount: (cached?.postCount || 0) + 1,
      relayHint: cached?.relayHint || (isRelayHint(relays[0]) ? relays[0] : undefined),
      lastEventByAuthor: nextByAuthor,
    });
    noteOwnThreadPost(gameId);
  }

  return { eventId: event.id, relays, tags };
}

export interface GameZapTimestamp {
  senderPubkey: string;
  createdAt: number;
}

/**
 * Fetch zap receipts (kind 9735) tagged with this game's address (`#a`),
 * returning the zapper's pubkey and timestamp so legacy moves that were zapped
 * without a public thread note can still recover their exact time.
 */
export async function fetchGameZapTimestamps(
  context: GameThreadContext,
): Promise<GameZapTimestamp[]> {
  const gameAddress = getGameThreadAddress(context.gameId, context.playerOne);
  const players = Array.from(
    new Set([context.playerOne, context.playerTwo].filter(Boolean) as string[]),
  );
  const playerSet = new Set(players.map((p) => p.toLowerCase()));
  const relayUrls = await getDiscoveryRelayUrls(players).catch(() => []);

  const events = await fetchEvents(
    { kinds: [9735], "#a": [gameAddress], limit: 100 },
    { relayUrls, timeoutMs: 5000 },
  );

  const results: GameZapTimestamp[] = [];
  const seen = new Set<string>();
  for (const ev of events) {
    if (!ev.id || seen.has(ev.id)) continue;
    seen.add(ev.id);

    const request = readZapRequest(ev.tags);
    if (!request) continue;
    const senderPubkey = request.pubkey;
    const createdAt = request.created_at || (ev.created_at ?? 0);
    if (!createdAt || !playerSet.has(senderPubkey)) continue;
    results.push({ senderPubkey, createdAt });
  }

  return results.sort((a, b) => a.createdAt - b.createdAt);
}

