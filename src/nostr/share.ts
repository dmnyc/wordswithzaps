import { nip19 } from "nostr-tools";
import {
  createEvent,
  fetchEvents,
  fetchUserReadRelays,
  getCurrentUser,
  getDiscoveryRelayUrls,
  publishEvent,
} from "./client";
import { encryptDirectMessage } from "./encryption";
import { sendNip17DM } from "./dm";
import { GAME_D_TAG_PREFIX, GAME_KIND } from "../types/nostr";

export type ShareMode =
  | "none"
  | "public-thread"
  | "public"
  | "public-reply"
  | "private"
  | "private-dm";

export interface GameThreadContext {
  gameId: string;
  playerOne: string;
  playerTwo?: string;
}

export interface GameThreadState {
  rootEventId: string;
  rootAuthor: string;
  lastEventId: string;
  lastAuthor: string;
  lastCreatedAt: number;
  postCount: number;
  relayHint?: string;
}

export interface ThreadEventLike {
  id: string;
  pubkey: string;
  created_at?: number;
  tags: string[][];
}

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const THREAD_STORAGE_PREFIX = "wwz_game_thread_";
const _threadCache = new Map<string, GameThreadState>();

/**
 * Deterministic NIP-33 game address used as an indexed `a` tag on kind 1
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
 * Resolve the canonical thread root and latest post from kind 1 events
 * referencing a game. Preserves external roots if Turn 1 replied to an
 * existing challenge note.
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
    const replyTag = ev.tags.find(
      (t) => t[0] === "e" && t[3] === "reply" && t[1],
    );
    if (replyTag?.[1] && byId.has(replyTag[1])) return replyTag[1];
    const rootTag = ev.tags.find(
      (t) => t[0] === "e" && t[3] === "root" && t[1],
    );
    if (rootTag?.[1] && byId.has(rootTag[1])) return rootTag[1];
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

  const latest = sorted[sorted.length - 1];

  // 1. If the earliest post explicitly replied to an external note as root, preserve that root.
  const earliestRootTag = sorted[0].tags.find(
    (t) => t[0] === "e" && t[3] === "root" && t[1],
  );
  if (earliestRootTag && !byId.has(earliestRootTag[1])) {
    return {
      rootEventId: earliestRootTag[1],
      rootAuthor: earliestRootTag[4] || "",
      lastEventId: latest.id,
      lastAuthor: latest.pubkey || "",
      lastCreatedAt: latest.created_at || 0,
      postCount: sorted.length,
      relayHint: earliestRootTag[2] || undefined,
    };
  }

  // 2. Otherwise pick the earliest top-level post (no NIP-10 root e-tag) as the root.
  const topLevelRoot = sorted.find(
    (ev) => !ev.tags.some((t) => t[0] === "e" && t[3] === "root" && t[1]),
  );

  if (topLevelRoot) {
    return {
      rootEventId: topLevelRoot.id,
      rootAuthor: topLevelRoot.pubkey || "",
      lastEventId: latest.id,
      lastAuthor: latest.pubkey || "",
      lastCreatedAt: latest.created_at || 0,
      postCount: sorted.length,
    };
  }

  // 3. Fallback: every discovered post has a root e-tag (external or internal).
  const rootEvent = earliestRootTag ? byId.get(earliestRootTag[1]) : undefined;
  return {
    rootEventId: rootEvent?.id || earliestRootTag?.[1] || sorted[0].id,
    rootAuthor:
      rootEvent?.pubkey || earliestRootTag?.[4] || sorted[0].pubkey || "",
    lastEventId: latest.id,
    lastAuthor: latest.pubkey || "",
    lastCreatedAt: latest.created_at || 0,
    postCount: sorted.length,
    relayHint: earliestRootTag?.[2] || undefined,
  };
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
}): string[][] {
  const { gameAddress, recipientPubkey, thread, explicitReplyTo } = options;
  const tags: string[][] = [];
  const pSet = new Set<string>();

  const addPubkey = (pk?: string) => {
    if (pk && HEX_64_RE.test(pk)) {
      pSet.add(pk.toLowerCase());
    }
  };

  if (explicitReplyTo) {
    const eTag = ["e", explicitReplyTo.eventId, explicitReplyTo.relayHint || "", "root"];
    if (explicitReplyTo.author && HEX_64_RE.test(explicitReplyTo.author)) {
      eTag.push(explicitReplyTo.author.toLowerCase());
    }
    tags.push(eTag);
    addPubkey(explicitReplyTo.author);
  } else if (thread) {
    const relayHint = thread.relayHint || "";
    const rootTag = ["e", thread.rootEventId, relayHint, "root"];
    if (thread.rootAuthor && HEX_64_RE.test(thread.rootAuthor)) {
      rootTag.push(thread.rootAuthor.toLowerCase());
    }
    tags.push(rootTag);
    addPubkey(thread.rootAuthor);

    if (thread.lastEventId && thread.lastEventId !== thread.rootEventId) {
      const replyTag = ["e", thread.lastEventId, relayHint, "reply"];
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
  for (const pk of pSet) {
    tags.push(["p", pk]);
  }

  tags.push(["t", "wordswithzaps"]);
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

  // Prefer relay state if it has at least as recent a post, otherwise keep cached latest
  if (fromRelays.lastCreatedAt >= cached.lastCreatedAt) {
    return {
      ...fromRelays,
      postCount: Math.max(fromRelays.postCount, cached.postCount),
    };
  }
  return {
    ...cached,
    rootEventId: fromRelays.rootEventId || cached.rootEventId,
    rootAuthor: fromRelays.rootAuthor || cached.rootAuthor,
    postCount: Math.max(fromRelays.postCount, cached.postCount),
  };
}

/**
 * Discover the existing kind 1 thread for a game from relays (merged with local cache).
 */
export async function fetchGameThread(
  context: GameThreadContext,
): Promise<GameThreadState | null> {
  if (!context.gameId || !context.playerOne) return null;

  const cached = getCachedGameThread(context.gameId);
  const gameAddress = getGameThreadAddress(context.gameId, context.playerOne);
  const authors = Array.from(
    new Set([context.playerOne, context.playerTwo].filter(Boolean) as string[]),
  );

  try {
    const relayUrls = await getDiscoveryRelayUrls(authors);
    const events = await fetchEvents(
      {
        kinds: [1],
        authors,
        "#a": [gameAddress],
        limit: 50,
      },
      { relayUrls, timeoutMs: 5000 },
    );

    const fromRelays = resolveGameThreadFromEvents(
      events.map((ev) => ({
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
    return merged;
  } catch {
    return cached;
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
    | "public-reply"
    | "private"
    | "private-dm";
  recipientPubkey: string;
  replyTo?: string;
  gameContext?: GameThreadContext;
  gameThread?: GameThreadState | null;
}): Promise<{ eventId?: string; thread?: GameThreadState | null }> {
  const { text, shareMode, recipientPubkey, replyTo, gameContext, gameThread } =
    options;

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
      activeThread = await fetchGameThread(gameContext);
    }

    const tags = buildGameThreadTags({
      gameAddress,
      recipientPubkey,
      thread: activeThread,
    });
    const event = createEvent(1, text, tags);
    const confirmedRelays = await publishEvent(event, {
      additionalRelays: recipientReadRelays,
    });

    const author = event.pubkey || getCurrentUser()?.pubkey || "";
    const createdAt = event.created_at || Math.floor(Date.now() / 1000);
    const relayHint =
      activeThread?.relayHint || Array.from(confirmedRelays)[0]?.url;

    let updatedThread: GameThreadState | null = activeThread;
    if (event.id) {
      updatedThread = activeThread
        ? {
            ...activeThread,
            lastEventId: event.id,
            lastAuthor: author,
            lastCreatedAt: createdAt,
            postCount: activeThread.postCount + 1,
            relayHint,
          }
        : {
            rootEventId: event.id,
            rootAuthor: author,
            lastEventId: event.id,
            lastAuthor: author,
            lastCreatedAt: createdAt,
            postCount: 1,
            relayHint,
          };
      if (gameContext?.gameId) {
        saveGameThreadCache(gameContext.gameId, updatedThread);
      }
    }

    return { eventId: event.id, thread: updatedThread };
  }

  if (shareMode === "public") {
    const tags = buildGameThreadTags({
      gameAddress,
      recipientPubkey,
      thread: null,
    });
    const event = createEvent(1, text, tags);
    const confirmedRelays = await publishEvent(event, {
      additionalRelays: recipientReadRelays,
    });

    // If this game had no thread yet, seed the thread cache with this root post
    if (event.id && gameContext?.gameId && !getCachedGameThread(gameContext.gameId)) {
      const author = event.pubkey || getCurrentUser()?.pubkey || "";
      const createdAt = event.created_at || Math.floor(Date.now() / 1000);
      saveGameThreadCache(gameContext.gameId, {
        rootEventId: event.id,
        rootAuthor: author,
        lastEventId: event.id,
        lastAuthor: author,
        lastCreatedAt: createdAt,
        postCount: 1,
        relayHint: Array.from(confirmedRelays)[0]?.url,
      });
    }

    return { eventId: event.id };
  }

  if (shareMode === "public-reply") {
    const target = decodeReplyTarget(replyTo || "");
    const tags = buildGameThreadTags({
      gameAddress,
      recipientPubkey,
      explicitReplyTo: target,
    });
    const replyEvent = createEvent(1, text, tags);
    const confirmedRelays = await publishEvent(replyEvent, {
      additionalRelays: recipientReadRelays,
    });

    // Record this external root + reply in the game thread cache so future turns continue it
    if (replyEvent.id && gameContext?.gameId) {
      const author = replyEvent.pubkey || getCurrentUser()?.pubkey || "";
      const createdAt = replyEvent.created_at || Math.floor(Date.now() / 1000);
      const existing = getCachedGameThread(gameContext.gameId);
      saveGameThreadCache(gameContext.gameId, {
        rootEventId: target.eventId,
        rootAuthor: target.author || "",
        lastEventId: replyEvent.id,
        lastAuthor: author,
        lastCreatedAt: createdAt,
        postCount: (existing?.postCount || 0) + 1,
        relayHint: target.relayHint || Array.from(confirmedRelays)[0]?.url,
      });
    }

    return { eventId: replyEvent.id };
  }

  if (shareMode === "private-dm") {
    if (!recipientPubkey) {
      throw new Error("Opponent pubkey not available for DM.");
    }
    await sendNip17DM(recipientPubkey, text);
    return {};
  }

  if (shareMode === "private") {
    if (!recipientPubkey) {
      throw new Error("Opponent pubkey not available for DM.");
    }
    const encrypted = await encryptDirectMessage(recipientPubkey, text);
    const event = createEvent(4, encrypted, [["p", recipientPubkey]]);
    await publishEvent(event, { additionalRelays: recipientReadRelays });
    return { eventId: event.id };
  }

  return {};
}
