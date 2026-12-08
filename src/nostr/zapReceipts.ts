/**
 * Notification subscriptions.
 *
 * Listens on the user's own relays for zap receipts (kind 9735) and for game
 * thread posts (kind 1) that mention the signed-in user, and adds them to the
 * notification store.
 */

import type { NDKEvent, NDKFilter } from "@nostr-dev-kit/ndk";
import { subscribeToEvents } from "./client";
import { addNotification } from "../stores/notificationStore";
import { findGameIdForThreadRoot } from "./share";
import { gameAddressOf, gameIdFromAddress, isRelayHint, rootOf } from "./threadReply";

type Unsub = { unsubscribe: () => void };

let zapUnsub: Unsub | null = null;
let threadUnsub: Unsub | null = null;
const processedIds = new Set<string>();

/** Start notification subscriptions for the signed-in user. */
export function startSubscriptions(userPubkey: string): void {
  stopSubscriptions();
  processedIds.clear();
  zapUnsub = subscribeZapReceipts(userPubkey);
  threadUnsub = subscribeGameThreadPosts(userPubkey);
}

/** Stop notification subscriptions. Called on disconnect. */
export function stopSubscriptions(): void {
  zapUnsub?.unsubscribe();
  zapUnsub = null;
  threadUnsub?.unsubscribe();
  threadUnsub = null;
}

// --- Game thread posts ---

const THREAD_LOOKBACK_DAYS = 14;

/**
 * Is this kind 1 note part of a game's conversation? It is when it names a
 * game (an `a` tag for a game address), answers a thread root this device
 * knows belongs to a game, or carries the #wordswithzaps topic the app adds
 * to every game post. Other mentions are not the bell's business.
 */
export function classifyGameThreadPost(tags: string[][], id: string, pubkey: string) {
  const gameAddress = gameAddressOf(tags);
  let gameId = gameIdFromAddress(gameAddress);
  if (!gameId) {
    gameId = findGameIdForThreadRoot(rootOf({ id, pubkey, tags }).id);
  }
  const isGamePost =
    Boolean(gameAddress || gameId) ||
    tags.some((t) => t[0] === "t" && t[1]?.toLowerCase() === "wordswithzaps");
  return { isGamePost, gameId, gameAddress };
}

/** Only the tags a reply needs, so stored notifications stay small. */
function replyTagsOf(tags: string[][]): string[][] {
  return tags
    .filter((t) => (t[0] === "e" || t[0] === "p" || t[0] === "a") && t[1])
    .slice(0, 30)
    .map((t) => t.slice(0, 5));
}

function subscribeGameThreadPosts(userPubkey: string): Unsub {
  const since = Math.floor(Date.now() / 1000) - THREAD_LOOKBACK_DAYS * 24 * 60 * 60;
  const filter: NDKFilter = { kinds: [1], "#p": [userPubkey], since };

  return subscribeToEvents(filter, (event: NDKEvent) => {
    if (!event.id || processedIds.has(event.id)) return;
    processedIds.add(event.id);
    if (event.pubkey === userPubkey) return; // our own posts are not news

    const { isGamePost, gameId, gameAddress } = classifyGameThreadPost(
      event.tags,
      event.id,
      event.pubkey,
    );
    if (!isGamePost) return;

    const relay = event.relay?.url;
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
  });
}

// --- Zap Receipt Subscriptions ---

function subscribeZapReceipts(userPubkey: string): Unsub {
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
      });
    } catch {
      // Ignore malformed zap receipts
    }
  });
}

/**
 * Parse amount in sats from a bolt11 invoice string.
 * Handles the standard BOLT11 amount encoding.
 */
function parseBolt11Amount(bolt11: string): number | undefined {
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
