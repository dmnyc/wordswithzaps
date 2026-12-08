/**
 * Zap receipt notifications.
 *
 * Listens for zap receipts (kind 9735) addressed to the signed-in user on the
 * user's own relays and adds them to the notification store.
 */

import type { NDKEvent, NDKFilter } from "@nostr-dev-kit/ndk";
import { subscribeToEvents } from "./client";
import { addNotification } from "../stores/notificationStore";

type Unsub = { unsubscribe: () => void };

let zapUnsub: Unsub | null = null;
const processedIds = new Set<string>();

/** Start notification subscriptions for the signed-in user. */
export function startSubscriptions(userPubkey: string): void {
  stopSubscriptions();
  processedIds.clear();
  zapUnsub = subscribeZapReceipts(userPubkey);
}

/** Stop notification subscriptions. Called on disconnect. */
export function stopSubscriptions(): void {
  zapUnsub?.unsubscribe();
  zapUnsub = null;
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

      addNotification({
        id: `zap_${event.id}`,
        type: "zap",
        fromPubkey: senderPubkey,
        content: zapComment,
        amount: amountSats,
        createdAt: event.created_at || Math.floor(Date.now() / 1000),
        read: false,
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
