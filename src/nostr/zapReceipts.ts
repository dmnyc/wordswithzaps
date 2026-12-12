/**
 * Notification subscriptions.
 *
 * Listens on the user's own relays for zap receipts (kind 9735) and for game
 * thread posts (kind 1) that mention the signed-in user, and adds them to the
 * notification store.
 */

import type { NDKEvent, NDKFilter } from "@nostr-dev-kit/ndk";
import { fetchEvents, getDiscoveryRelayUrls, subscribeToEvents } from "./client";
import { addNotification, setNotificationsSyncing } from "../stores/notificationStore";
import { clearModeration, loadModeration } from "../stores/moderationStore";
import { findGameIdForThreadRoot } from "./share";
import { gameAddressOf, gameIdFromAddress, isRelayHint, rootOf } from "./threadReply";

type Unsub = { unsubscribe: () => void };

let zapUnsub: Unsub | null = null;
let threadUnsub: Unsub | null = null;
const processedIds = new Set<string>();
// Bumped on every start and stop, so a lookup that finishes after sign-out
// (or an account switch) adds nothing.
let session = 0;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
// Stop showing placeholders even if a relay never finishes.
const SYNC_TIMEOUT_MS = 10000;

/** Run fn the first time only; EOSE can fire again as relays reconnect. */
function once(fn: () => void): () => void {
  let called = false;
  return () => {
    if (called) return;
    called = true;
    fn();
  };
}

/** Start notification subscriptions for the signed-in user. */
export function startSubscriptions(userPubkey: string): void {
  stopSubscriptions();
  processedIds.clear();
  // The bell shows loading placeholders until both first fetches finish
  // (or give up), so an empty list isn't mistaken for "no notifications".
  const mine = session;
  let pending = 2;
  setNotificationsSyncing(true);
  const fetched = () => {
    if (mine !== session) return;
    pending -= 1;
    if (pending <= 0) setNotificationsSyncing(false);
  };
  syncTimer = setTimeout(() => {
    if (mine === session) setNotificationsSyncing(false);
  }, SYNC_TIMEOUT_MS);
  zapUnsub = subscribeZapReceipts(userPubkey, once(fetched));
  threadUnsub = subscribeGameThreadPosts(userPubkey, once(fetched));
  // Mute and follow lists filter the bell; fine to fail (the cached copy stays).
  loadModeration(userPubkey).catch(() => {});
}

/** Stop notification subscriptions. Called on disconnect. */
export function stopSubscriptions(): void {
  session++;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = null;
  setNotificationsSyncing(false);
  zapUnsub?.unsubscribe();
  zapUnsub = null;
  threadUnsub?.unsubscribe();
  threadUnsub = null;
  clearModeration();
}

// --- Game thread posts ---

const THREAD_LOOKBACK_DAYS = 14;

/**
 * Is this kind 1 note part of a game's conversation? Only game threads reach
 * the bell; every other mention is noise here. It is when it names a game (an
 * `a` tag for a game address, which every post the app writes carries), or
 * answers a thread root this device knows belongs to a game. Otherwise
 * `rootId` is the thread root to look up: a reply written in another Nostr
 * client carries only the root's id, and the root names the game.
 */
export function classifyGameThreadPost(tags: string[][], id: string, pubkey: string) {
  const gameAddress = gameAddressOf(tags);
  let gameId = gameIdFromAddress(gameAddress);
  const root = rootOf({ id, pubkey, tags });
  if (!gameId) gameId = findGameIdForThreadRoot(root.id);
  return {
    isGamePost: Boolean(gameId),
    gameId,
    gameAddress: gameId ? gameAddress : undefined,
    rootId: root.id !== id ? root.id : undefined,
    rootRelay: root.relay || undefined,
    rootPubkey: root.pubkey,
  };
}

type GameRef = { gameId: string; gameAddress: string } | null;
const rootLookups = new Map<string, Promise<GameRef>>();

/** The game a thread root belongs to, fetched once per root. */
function gameOfRoot(rootId: string, relay?: string, pubkey?: string): Promise<GameRef> {
  const cached = rootLookups.get(rootId);
  if (cached) return cached;
  const lookup = (async (): Promise<GameRef> => {
    const discovery = await getDiscoveryRelayUrls(pubkey ? [pubkey] : []).catch(() => []);
    const relayUrls = relay ? [relay, ...discovery.filter((r) => r !== relay)] : discovery;
    const [root] = await fetchEvents(
      { ids: [rootId], limit: 1 },
      { relayUrls: relayUrls.length ? relayUrls : undefined, timeoutMs: 5000 },
    );
    const gameAddress = root ? gameAddressOf(root.tags) : undefined;
    const gameId = gameIdFromAddress(gameAddress);
    return gameId && gameAddress ? { gameId, gameAddress } : null;
  })().catch(() => {
    rootLookups.delete(rootId); // a failed lookup may succeed later
    return null;
  });
  rootLookups.set(rootId, lookup);
  return lookup;
}

const KEPT_TAGS = new Set(["e", "p", "a", "q", "t"]);

/**
 * Only the tags replies and mute matching need (thread, people, game, quotes,
 * hashtags), so stored notifications stay small.
 */
export function replyTagsOf(tags: string[][]): string[][] {
  return tags
    .filter((t) => KEPT_TAGS.has(t[0]) && t[1])
    .slice(0, 30)
    .map((t) => t.slice(0, 5));
}

function subscribeGameThreadPosts(userPubkey: string, onFetched?: () => void): Unsub {
  const since = Math.floor(Date.now() / 1000) - THREAD_LOOKBACK_DAYS * 24 * 60 * 60;
  const filter: NDKFilter = { kinds: [1], "#p": [userPubkey], since };

  return subscribeToEvents(filter, (event: NDKEvent) => {
    if (!event.id || processedIds.has(event.id)) return;
    processedIds.add(event.id);
    if (event.pubkey === userPubkey) return; // our own posts are not news

    const post = classifyGameThreadPost(event.tags, event.id, event.pubkey);
    const relay = event.relay?.url;
    const add = (gameId: string, gameAddress: string | undefined) =>
      addNotification({
        id: `thread_${event.id}`,
        type: "thread",
        fromPubkey: event.pubkey,
        content: event.content,
        createdAt: event.created_at || Math.floor(Date.now() / 1000),
        read: false,
        gameId,
        gameAddress,
        eventId: event.id,
        tags: replyTagsOf(event.tags),
        relay: isRelayHint(relay) ? relay : undefined,
      });

    if (post.gameId) {
      add(post.gameId, post.gameAddress);
    } else if (post.rootId) {
      const mine = session;
      gameOfRoot(post.rootId, post.rootRelay, post.rootPubkey).then((game) => {
        if (game && mine === session) add(game.gameId, game.gameAddress);
      });
    }
  }, onFetched);
}

// --- Zap Receipt Subscriptions ---

function subscribeZapReceipts(userPubkey: string, onFetched?: () => void): Unsub {
  const since = Math.floor(Date.now() / 1000) - 7 * 24 * 60 * 60; // 7 days
  const filter: NDKFilter = {
    kinds: [9735],
    "#p": [userPubkey],
    since,
  };

  return subscribeToEvents(filter, (event: NDKEvent) => {
    if (processedIds.has(event.id)) return;
    processedIds.add(event.id);

    try {
      const descriptionTag = event.tags.find((t) => t[0] === "description");
      if (!descriptionTag?.[1]) return;

      const zapRequest = JSON.parse(descriptionTag[1]);
      const senderPubkey = zapRequest.pubkey;
      if (!senderPubkey || senderPubkey === userPubkey) return;

      // Extract amount from bolt11
      let amountSats: number | undefined;
      const bolt11Tag = event.tags.find((t) => t[0] === "bolt11");
      if (bolt11Tag?.[1]) {
        amountSats = parseBolt11Amount(bolt11Tag[1]);
      }

      // Fall back to zap request amount tag
      if (!amountSats) {
        const amountTag = zapRequest.tags?.find(
          (t: string[]) => t[0] === "amount",
        );
        if (amountTag?.[1]) {
          amountSats = Math.floor(parseInt(amountTag[1], 10) / 1000);
        }
      }

      const zapComment = zapRequest.content || undefined;
      // Zaps sent from a game carry the game's address (an `a` tag).
      const gameAddress =
        gameAddressOf(event.tags) ??
        gameAddressOf(Array.isArray(zapRequest.tags) ? zapRequest.tags : []);

      addNotification({
        id: `zap_${event.id}`,
        type: "zap",
        fromPubkey: senderPubkey,
        content: zapComment,
        amount: amountSats,
        createdAt: event.created_at || Math.floor(Date.now() / 1000),
        read: false,
        gameAddress,
        gameId: gameIdFromAddress(gameAddress),
        // The zapped note's thread and hashtags, for mute matching.
        tags: Array.isArray(zapRequest.tags)
          ? replyTagsOf(zapRequest.tags).filter((t) => t[0] !== "p")
          : undefined,
      });
    } catch {
      // Ignore malformed zap receipts
    }
  }, onFetched);
}

/**
 * Parse amount in sats from a bolt11 invoice string.
 * Handles the standard BOLT11 amount encoding.
 */
export function parseBolt11Amount(bolt11: string): number | undefined {
  const lower = bolt11.toLowerCase();
  // Match lnbc<amount><multiplier>
  const match = lower.match(/^lnbc(\d+)([munp]?)1/);
  if (!match) return undefined;

  const num = parseInt(match[1], 10);
  const multiplier = match[2];

  switch (multiplier) {
    case "":
      return num * 100_000_000; // BTC to sats
    case "m":
      return num * 100_000; // mBTC to sats
    case "u":
      return num * 100; // uBTC to sats
    case "n":
      return Math.floor(num / 10); // nBTC to sats
    case "p":
      return Math.floor(num / 10_000); // pBTC to sats
    default:
      return undefined;
  }
}
