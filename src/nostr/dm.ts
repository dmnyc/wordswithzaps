/**
 * DM Module
 *
 * Handles sending/receiving DMs via NIP-04 (legacy) and NIP-17 (private).
 * Manages subscriptions for incoming messages and zap receipts.
 */

import { generateSecretKey } from "nostr-tools";
import {
  NDKEvent,
  NDKPrivateKeySigner,
  NDKRelaySet,
  NDKRelayStatus,
} from "@nostr-dev-kit/ndk";
import type { NDKFilter } from "@nostr-dev-kit/ndk";
import {
  getNDK,
  getCurrentUser,
  createEvent,
  publishEvent,
  subscribeToEvents,
  fetchEvents,
  fetchUserRelays,
  fetchUserRelayList,
  fetchUserReadRelays,
  getRelayUrls,
  markCoreRelays,
  mergeRelayUrls,
  onUserRelaysLoaded,
  pinRelays,
} from "./client";
import {
  encryptDirectMessage,
  decryptDirectMessage,
  decryptMessage,
} from "./encryption";
import {
  addMessage,
  getConversations,
  getIncomingMessages,
  hasMessage,
} from "../stores/dmStore";
import {
  addNotification,
  addNotifications,
} from "../stores/notificationStore";
import type { DMMessage } from "../stores/dmStore";
import { DEFAULT_RELAYS, DM_RELAY_KIND, METADATA_RELAYS } from "../types/nostr";

// --- Subscription management ---
type Unsub = { unsubscribe: () => void };
let _nip04Unsub: Unsub | null = null;
let _nip17Unsub: Unsub | null = null;
let _zapUnsub: Unsub | null = null;
let _relaysUnsub: (() => void) | null = null;
let _activeSubscriptionPubkey: string | null = null;
const _processedIds = new Set<string>();
const _inFlightIds = new Set<string>();
let _historyFetchInFlight: Promise<void> | null = null;
const _convoFetchInFlight = new Map<string, Promise<void>>();

// Limit concurrent NIP-04 decryptions to prevent extension prompt flood
let _decryptQueue: Promise<void> = Promise.resolve();
function queueDecrypt<T>(fn: () => Promise<T>): Promise<T> {
  const result = _decryptQueue.then(fn, fn);
  _decryptQueue = result.then(
    () => {},
    () => {},
  );
  return result;
}

/**
 * Backfill notificationStore from already-cached incoming DMs in dmStore
 * (marked read so historical messages appear in the top menu without inflating unread badges).
 */
export function syncDMNotifications(userPubkey: string): void {
  if (!userPubkey) return;
  const incoming = getIncomingMessages(userPubkey);
  if (incoming.length === 0) return;

  addNotifications(
    incoming.map((msg) => ({
      id: `dm_${msg.id}`,
      type: "dm" as const,
      fromPubkey: msg.fromPubkey,
      content:
        msg.content.length > 100
          ? msg.content.slice(0, 100) + "..."
          : msg.content,
      conversationPubkey: msg.fromPubkey,
      createdAt: msg.createdAt,
      read: true,
    })),
  );
}

/**
 * Start all DM and notification subscriptions.
 * Called when user connects.
 */
export function startSubscriptions(userPubkey: string): void {
  stopSubscriptions();
  _processedIds.clear();
  _inFlightIds.clear();
  _activeSubscriptionPubkey = userPubkey;

  // Ensure previously-cached historical DMs appear in the top Notifications menu
  syncDMNotifications(userPubkey);

  _nip04Unsub = subscribeNip04(userPubkey);
  _nip17Unsub = subscribeNip17(userPubkey);
  _zapUnsub = subscribeZapReceipts(userPubkey);

  // When NIP-65 relays finish loading after login, backfill history for silent signers
  _relaysUnsub = onUserRelaysLoaded((loadedPubkey) => {
    if (loadedPubkey !== _activeSubscriptionPubkey) return;
    if (isSilentSigner()) {
      fetchDMHistory(userPubkey).catch(() => {});
    }
  });

  // For silent local keypair signers, backfill DM history immediately on login
  // (NIP-07 extensions may prompt per decrypt, so history fetches on DMPanel open)
  if (isSilentSigner()) {
    fetchDMHistory(userPubkey).catch(() => {});
  }
}

/**
 * Stop all subscriptions. Called on disconnect.
 */
export function stopSubscriptions(): void {
  _nip04Unsub?.unsubscribe();
  _nip04Unsub = null;
  _nip17Unsub?.unsubscribe();
  _nip17Unsub = null;
  _zapUnsub?.unsubscribe();
  _zapUnsub = null;
  _relaysUnsub?.();
  _relaysUnsub = null;
  _activeSubscriptionPubkey = null;
}

function isSilentSigner(): boolean {
  try {
    return getNDK().signer instanceof NDKPrivateKeySigner;
  } catch {
    return false;
  }
}

async function getDMRelayUrls(
  userPubkey: string,
  partnerPubkey?: string,
): Promise<string[]> {
  const [userRelays, dmRelays, partnerRelays] = await Promise.all([
    fetchUserRelays(userPubkey).catch(() => ({ read: [], write: [], all: [] })),
    fetchDMRelays(userPubkey).catch(() => []),
    partnerPubkey
      ? fetchUserRelays(partnerPubkey).catch(() => ({
          read: [],
          write: [],
          all: [],
        }))
      : Promise.resolve({ read: [], write: [], all: [] }),
  ]);

  return mergeRelayUrls(
    dmRelays,
    userRelays.read,
    userRelays.write,
    partnerRelays.read,
    partnerRelays.write,
    getRelayUrls(),
    DEFAULT_RELAYS,
  );
}

// --- Shared event processors ---

function processNip04Event(
  event: NDKEvent,
  userPubkey: string,
  options: { silent?: boolean } = {},
): Promise<void> {
  if (!event.id || _processedIds.has(event.id) || _inFlightIds.has(event.id)) {
    return Promise.resolve();
  }

  const isOwnMessage = event.pubkey === userPubkey;
  const otherPubkey = isOwnMessage
    ? event.tags.find((t) => t[0] === "p")?.[1] || ""
    : event.pubkey;

  if (!otherPubkey) return Promise.resolve();

  // Skip already-cached messages before calling the signer/extension to decrypt
  if (hasMessage(otherPubkey, event.id)) {
    _processedIds.add(event.id);
    return Promise.resolve();
  }

  _inFlightIds.add(event.id);

  // Queue decryption to avoid flooding extension with prompts
  return queueDecrypt(async () => {
    try {
      const plaintext = await decryptDirectMessage(
        isOwnMessage ? otherPubkey : event.pubkey,
        event.content,
      );

      _processedIds.add(event.id);

      const createdAt = event.created_at || Math.floor(Date.now() / 1000);
      const msg: DMMessage = {
        id: event.id,
        fromPubkey: event.pubkey,
        toPubkey: isOwnMessage ? otherPubkey : userPubkey,
        content: plaintext,
        createdAt,
        protocol: "nip04",
      };

      addMessage(msg, isOwnMessage, { silent: options.silent });

      if (!isOwnMessage) {
        addNotification({
          id: `dm_${event.id}`,
          type: "dm",
          fromPubkey: event.pubkey,
          content:
            plaintext.length > 100
              ? plaintext.slice(0, 100) + "..."
              : plaintext,
          conversationPubkey: event.pubkey,
          createdAt,
          read: Boolean(options.silent),
        });
      }
    } catch (err) {
      console.warn("[DM] Failed to decrypt NIP-04 message:", err);
    } finally {
      _inFlightIds.delete(event.id);
    }
  });
}

async function processNip17Event(
  event: NDKEvent,
  userPubkey: string,
  options: { silent?: boolean } = {},
): Promise<void> {
  if (!event.id || _processedIds.has(event.id) || _inFlightIds.has(event.id)) {
    return;
  }

  _inFlightIds.add(event.id);

  try {
    const rumor = await unwrapGiftWrap(event, userPubkey);
    if (!rumor) return;

    _processedIds.add(event.id);
    if (rumor.kind !== 14) return;

    const isOwnMessage = rumor.pubkey === userPubkey;
    const otherPubkey = isOwnMessage
      ? rumor.tags?.find((t: string[]) => t[0] === "p")?.[1] || ""
      : rumor.pubkey;

    if (!otherPubkey) return;

    const createdAt = rumor.created_at || Math.floor(Date.now() / 1000);
    const msg: DMMessage = {
      id: rumor.id || event.id,
      fromPubkey: rumor.pubkey,
      toPubkey: isOwnMessage ? otherPubkey : userPubkey,
      content: rumor.content,
      createdAt,
      protocol: "nip17",
    };

    addMessage(msg, isOwnMessage, { silent: options.silent });

    if (!isOwnMessage) {
      addNotification({
        id: `dm_${rumor.id || event.id}`,
        type: "dm",
        fromPubkey: rumor.pubkey,
        content:
          rumor.content.length > 100
            ? rumor.content.slice(0, 100) + "..."
            : rumor.content,
        conversationPubkey: rumor.pubkey,
        createdAt,
        read: Boolean(options.silent),
      });
    }
  } catch (err) {
    console.warn("[DM] Failed to unwrap NIP-17 gift wrap:", err);
  } finally {
    _inFlightIds.delete(event.id);
  }
}

// --- Historical DM Backfill ---

/** Live NIP-04 subscription window (24 hours). */
const NIP04_LIVE_WINDOW_SEC = 24 * 60 * 60;
/**
 * Live NIP-17 subscription window (7 days). Gift wraps use randomized
 * timestamps up to 2 days in the past, so the window is wider.
 */
const NIP17_LIVE_WINDOW_SEC = 7 * 24 * 60 * 60;

/**
 * Fetch historical NIP-04 and NIP-17 DMs across the user's NIP-65 relays,
 * kind 10050 DM relays, and default relays. Safe to call repeatedly; already
 * cached messages are skipped before decryption.
 */
export async function fetchDMHistory(
  userPubkey: string,
  options: { limit?: number } = {},
): Promise<void> {
  if (!userPubkey) return;
  if (_historyFetchInFlight) return _historyFetchInFlight;

  const limit = options.limit ?? 60;

  const run = (async () => {
    const relayUrls = await getDMRelayUrls(userPubkey);

    const [receivedNip04, sentNip04, nip17Wraps] = await Promise.all([
      fetchEvents(
        { kinds: [4], "#p": [userPubkey], limit },
        { relayUrls, timeoutMs: 8000 },
      ).catch(() => [] as NDKEvent[]),
      fetchEvents(
        { kinds: [4], authors: [userPubkey], limit },
        { relayUrls, timeoutMs: 8000 },
      ).catch(() => [] as NDKEvent[]),
      fetchEvents(
        { kinds: [1059], "#p": [userPubkey], limit },
        { relayUrls, timeoutMs: 8000 },
      ).catch(() => [] as NDKEvent[]),
    ]);

    // Deduplicate NIP-04 events and decrypt newest-first so top conversations appear immediately
    const nip04ById = new Map<string, NDKEvent>();
    for (const ev of [...receivedNip04, ...sentNip04]) {
      if (ev.id && !nip04ById.has(ev.id)) {
        nip04ById.set(ev.id, ev);
      }
    }
    const sortedNip04 = Array.from(nip04ById.values()).sort(
      (a, b) => (b.created_at || 0) - (a.created_at || 0),
    );

    const nip17ById = new Map<string, NDKEvent>();
    for (const ev of nip17Wraps) {
      if (ev.id && !nip17ById.has(ev.id)) {
        nip17ById.set(ev.id, ev);
      }
    }
    const sortedNip17 = Array.from(nip17ById.values()).sort(
      (a, b) => (b.created_at || 0) - (a.created_at || 0),
    );

    // Only events older than the live subscription windows are "history".
    // Anything inside those windows is something the live subscriptions would
    // have surfaced as unread, so the backfill must not silently mark it read
    // just because it won the race to process the event first.
    const nowSec = Math.floor(Date.now() / 1000);
    const nip04Cutoff = nowSec - NIP04_LIVE_WINDOW_SEC;
    const nip17Cutoff = nowSec - NIP17_LIVE_WINDOW_SEC;

    await Promise.all([
      Promise.allSettled(
        sortedNip04.map((ev) =>
          processNip04Event(ev, userPubkey, {
            silent: (ev.created_at || 0) < nip04Cutoff,
          }),
        ),
      ),
      (async () => {
        for (const ev of sortedNip17) {
          await processNip17Event(ev, userPubkey, {
            silent: (ev.created_at || 0) < nip17Cutoff,
          });
        }
      })(),
    ]);
  })();

  _historyFetchInFlight = run;
  try {
    await run;
  } finally {
    if (_historyFetchInFlight === run) {
      _historyFetchInFlight = null;
    }
  }
}

/**
 * Fetch full NIP-04 message history for a specific conversation partner across
 * both users' NIP-65 relays and default relays.
 */
export async function fetchConversationHistory(
  userPubkey: string,
  partnerPubkey: string,
  options: { limit?: number } = {},
): Promise<void> {
  if (!userPubkey || !partnerPubkey) return;
  const key = `${userPubkey}:${partnerPubkey}`;
  const existing = _convoFetchInFlight.get(key);
  if (existing) return existing;

  const limit = options.limit ?? 100;

  const run = (async () => {
    const relayUrls = await getDMRelayUrls(userPubkey, partnerPubkey);

    const [fromPartner, toPartner] = await Promise.all([
      fetchEvents(
        { kinds: [4], authors: [partnerPubkey], "#p": [userPubkey], limit },
        { relayUrls, timeoutMs: 8000 },
      ).catch(() => [] as NDKEvent[]),
      fetchEvents(
        { kinds: [4], authors: [userPubkey], "#p": [partnerPubkey], limit },
        { relayUrls, timeoutMs: 8000 },
      ).catch(() => [] as NDKEvent[]),
    ]);

    const byId = new Map<string, NDKEvent>();
    for (const ev of [...fromPartner, ...toPartner]) {
      if (ev.id && !byId.has(ev.id)) {
        byId.set(ev.id, ev);
      }
    }
    const sorted = Array.from(byId.values()).sort(
      (a, b) => (b.created_at || 0) - (a.created_at || 0),
    );

    await Promise.allSettled(
      sorted.map((ev) => processNip04Event(ev, userPubkey, { silent: true })),
    );
  })();

  _convoFetchInFlight.set(key, run);
  try {
    await run;
  } finally {
    if (_convoFetchInFlight.get(key) === run) {
      _convoFetchInFlight.delete(key);
    }
  }
}

// --- NIP-04 (Legacy DMs) ---

function subscribeNip04(userPubkey: string): Unsub {
  const since = Math.floor(Date.now() / 1000) - NIP04_LIVE_WINDOW_SEC;
  const filter: NDKFilter = {
    kinds: [4],
    "#p": [userPubkey],
    since,
  };

  // Also subscribe to our own sent messages
  const sentFilter: NDKFilter = {
    kinds: [4],
    authors: [userPubkey],
    since,
  };

  const handleEvent = (event: NDKEvent) => {
    void processNip04Event(event, userPubkey, { silent: false });
  };

  const sub1 = subscribeToEvents(filter, handleEvent);
  const sub2 = subscribeToEvents(sentFilter, handleEvent);

  // Also subscribe on the user's NIP-65 read + write relays in case they aren't in DEFAULT_RELAYS
  const extraSubs: Unsub[] = [];
  let unsubscribed = false;
  fetchUserRelays(userPubkey)
    .then((userRelays) => {
      if (unsubscribed) return;
      const ndk = getNDK();
      const poolUrls = new Set(
        Array.from(ndk.pool.relays.values()).map((r) =>
          r.url.trim().toLowerCase().replace(/\/+$/, ""),
        ),
      );
      const extraRelays = mergeRelayUrls(
        userRelays.read,
        userRelays.write,
      ).filter((url) => !poolUrls.has(url));
      if (extraRelays.length === 0) return;

      // Hold these for the life of the subscription (NDK would otherwise drop
      // temporary relays after 30s and the live DM feed would go quiet).
      const releaseRelays = pinRelays(extraRelays);
      extraSubs.push({ unsubscribe: releaseRelays });
      const relaySet = NDKRelaySet.fromRelayUrls(extraRelays, ndk, true);
      const extraSub1 = ndk.subscribe(filter, {
        closeOnEose: false,
        relaySet,
      });
      extraSub1.on("event", handleEvent);
      const extraSub2 = ndk.subscribe(sentFilter, {
        closeOnEose: false,
        relaySet,
      });
      extraSub2.on("event", handleEvent);
      extraSubs.push(
        { unsubscribe: () => extraSub1.stop() },
        { unsubscribe: () => extraSub2.stop() },
      );
    })
    .catch(() => {});

  return {
    unsubscribe: () => {
      unsubscribed = true;
      sub1.unsubscribe();
      sub2.unsubscribe();
      extraSubs.forEach((s) => s.unsubscribe());
    },
  };
}

export async function sendNip04DM(
  recipientPubkey: string,
  text: string,
): Promise<DMMessage> {
  const user = getCurrentUser();
  if (!user?.pubkey) throw new Error("Not connected");

  const encrypted = await encryptDirectMessage(recipientPubkey, text);
  const event = createEvent(4, encrypted, [["p", recipientPubkey]]);
  const recipientReadRelays = await fetchUserReadRelays(recipientPubkey).catch(
    () => [],
  );
  await publishEvent(event, { additionalRelays: recipientReadRelays });

  const msg: DMMessage = {
    id: event.id || `pending_${Date.now()}`,
    fromPubkey: user.pubkey,
    toPubkey: recipientPubkey,
    content: text,
    createdAt: Math.floor(Date.now() / 1000),
    protocol: "nip04",
  };

  addMessage(msg, true);
  return msg;
}

// --- NIP-17 (Private DMs via Gift Wrap) ---

function subscribeNip17(userPubkey: string): Unsub {
  // NIP-17 gift wraps use randomized timestamps (up to 2 days in the past)
  // so we need a wider window to catch recent messages
  const since = Math.floor(Date.now() / 1000) - NIP17_LIVE_WINDOW_SEC;
  const filter: NDKFilter = {
    kinds: [1059],
    "#p": [userPubkey],
    since,
  };

  const handleEvent = (event: NDKEvent) => {
    void processNip17Event(event, userPubkey, { silent: false });
  };

  // Subscribe on default pool relays
  const poolSub = subscribeToEvents(filter, handleEvent);

  // Also subscribe on the user's DM relays (kind 10050).
  // Senders publish gift wraps to these relays — they may be different
  // from pool relays and may require NIP-42 auth (e.g. inbox.nostr.wine).
  // We add them to the pool and create a second subscription after connecting.
  let dmRelaySub: Unsub | null = null;
  let unsubscribed = false;
  fetchDMRelays(userPubkey)
    .then(async (dmRelays) => {
      if (unsubscribed || dmRelays.length === 0) return;

      const ndk = getNDK();

      // The user's own DM inbox relays (kind 10050) are part of their relays.
      markCoreRelays(dmRelays);

      // Add each DM relay to the pool and wait for connection
      for (const relayUrl of dmRelays) {
        try {
          const relay = ndk.pool.getRelay(relayUrl, true);
          relay.on("disconnect", () => {
            // Auto-reconnect DM relays after a brief delay
            setTimeout(() => {
              relay.connect().catch(() => {});
            }, 3000);
          });
          if (relay.status < NDKRelayStatus.CONNECTED) {
            await relay.connect().catch(() => {});
          }
        } catch {
          // Ignore individual relay failures
        }
      }

      // Wait briefly for connections to settle
      await new Promise((r) => setTimeout(r, 2000));
      if (unsubscribed) return;

      // Create a subscription specifically on the DM relays
      const relaySet = NDKRelaySet.fromRelayUrls(dmRelays, ndk, true);
      const sub = ndk.subscribe(filter, { closeOnEose: false, relaySet });
      sub.on("event", handleEvent);
      dmRelaySub = { unsubscribe: () => sub.stop() };
    })
    .catch(() => {});

  // Also subscribe on conversation partners' write relays.
  // Some clients (e.g. Amethyst) publish gift wraps to the sender's
  // own relays rather than looking up the recipient's kind 10050 DM relays.
  const partnerRelaySubs: Unsub[] = [];
  const conversations = getConversations();
  if (conversations.length > 0) {
    const ndk = getNDK();
    const poolUrls = new Set(
      Array.from(ndk.pool.relays.values()).map((r) =>
        r.url.trim().toLowerCase().replace(/\/+$/, ""),
      ),
    );

    const partnerPubkeys = conversations.slice(0, 10).map((c) => c.pubkey);
    Promise.all(
      partnerPubkeys.map(async (pubkey) => {
        try {
          const relays = await fetchUserRelayList(pubkey);
          if (unsubscribed) return;
          const newRelays = relays.filter((r) => {
            const normalized = r.trim().toLowerCase().replace(/\/+$/, "");
            return !poolUrls.has(normalized);
          });
          if (newRelays.length > 0) {
            console.log(
              "[DM] NIP-17 partner",
              pubkey.slice(0, 8),
              "extra relays:",
              newRelays,
            );
            // Hold the partner's relays while this subscription runs; NDK
            // would otherwise drop them 30s after adding them.
            const releaseRelays = pinRelays(newRelays);
            const relaySet = NDKRelaySet.fromRelayUrls(newRelays, ndk, true);
            const sub = ndk.subscribe(filter, { closeOnEose: false, relaySet });
            sub.on("event", handleEvent);
            partnerRelaySubs.push({
              unsubscribe: () => {
                sub.stop();
                releaseRelays();
              },
            });
          }
        } catch {
          // Ignore failures for individual partners
        }
      }),
    ).catch(() => {});
  }

  return {
    unsubscribe: () => {
      unsubscribed = true;
      poolSub.unsubscribe();
      dmRelaySub?.unsubscribe();
      partnerRelaySubs.forEach((s) => s.unsubscribe());
    },
  };
}

/**
 * Unwrap a NIP-17 gift wrap: kind 1059 → kind 13 (seal) → kind 14 (rumor)
 */
async function unwrapGiftWrap(
  giftWrap: NDKEvent,
  userPubkey: string,
): Promise<{
  id: string;
  pubkey: string;
  content: string;
  kind: number;
  created_at: number;
  tags: string[][];
} | null> {
  void userPubkey;
  const ndk = getNDK();
  const signer = ndk.signer;
  if (!signer) return null;

  const decryptNip44 = async (senderPubkey: string, ciphertext: string) => {
    try {
      return await decryptMessage(senderPubkey, ciphertext);
    } catch {
      const sender = ndk.getUser({ pubkey: senderPubkey });
      return signer.decrypt(sender, ciphertext, "nip44");
    }
  };

  try {
    // Decrypt gift wrap content → seal (kind 13)
    const sealJson = await decryptNip44(giftWrap.pubkey, giftWrap.content);
    const seal = JSON.parse(sealJson);

    if (seal.kind !== 13) return null;

    // Decrypt seal content → rumor (kind 14)
    const rumorJson = await decryptNip44(seal.pubkey, seal.content);
    const rumor = JSON.parse(rumorJson);

    // Verify pubkey chain: seal pubkey must match rumor pubkey
    if (seal.pubkey !== rumor.pubkey) {
      console.warn("[DM] NIP-17 pubkey mismatch: seal vs rumor");
      return null;
    }

    return rumor;
  } catch (err) {
    console.warn("[DM] Failed to unwrap gift wrap:", err);
    return null;
  }
}

export async function sendNip17DM(
  recipientPubkey: string,
  text: string,
): Promise<DMMessage> {
  const ndk = getNDK();
  const signer = ndk.signer;
  if (!signer) throw new Error("No signer available");

  const sender = await signer.user();
  const now = Math.floor(Date.now() / 1000);
  const twoDays = 2 * 24 * 60 * 60;
  const randomTs = () => now - Math.floor(Math.random() * twoDays);

  // Rumor (unsigned kind 14)
  const rumor = {
    kind: 14,
    content: text,
    tags: [["p", recipientPubkey]],
    created_at: now,
    pubkey: sender.pubkey,
  };

  // Send to recipient
  await sendGiftWrap(rumor, recipientPubkey, signer, ndk, randomTs);

  // Send self-copy so we can recover sent messages
  await sendGiftWrap(rumor, sender.pubkey, signer, ndk, randomTs);

  const msg: DMMessage = {
    id: `nip17_${now}_${Math.random().toString(36).slice(2, 9)}`,
    fromPubkey: sender.pubkey,
    toPubkey: recipientPubkey,
    content: text,
    createdAt: now,
    protocol: "nip17",
  };

  addMessage(msg, true);
  return msg;
}

async function sendGiftWrap(
  rumor: Record<string, unknown>,
  targetPubkey: string,
  signer: NonNullable<ReturnType<typeof getNDK>["signer"]>,
  ndk: ReturnType<typeof getNDK>,
  randomTs: () => number,
): Promise<void> {
  const recipient = ndk.getUser({ pubkey: targetPubkey });

  // Seal (kind 13) - encrypt rumor to target
  const sealContent = await signer.encrypt(
    recipient,
    JSON.stringify(rumor),
    "nip44",
  );
  const seal = new NDKEvent(ndk);
  seal.kind = 13;
  seal.content = sealContent;
  seal.created_at = randomTs();
  await seal.sign(signer);

  // Gift wrap (kind 1059) with ephemeral key
  const ephemeralSigner = new NDKPrivateKeySigner(generateSecretKey());
  const wrapContent = await ephemeralSigner.encrypt(
    recipient,
    JSON.stringify(seal.rawEvent()),
    "nip44",
  );
  const wrap = new NDKEvent(ndk);
  wrap.kind = 1059;
  wrap.content = wrapContent;
  wrap.tags = [["p", targetPubkey]];
  wrap.created_at = randomTs();
  await wrap.sign(ephemeralSigner);

  // Publish to recipient's DM relays (kind 10050), NIP-65 read relays, pool relays, and defaults
  try {
    const [dmRelays, readRelays] = await Promise.all([
      fetchDMRelays(targetPubkey).catch(() => []),
      fetchUserReadRelays(targetPubkey).catch(() => []),
    ]);
    const poolRelayUrls = Array.from(ndk.pool.relays.values()).map(
      (r) => r.url,
    );
    const allRelays = mergeRelayUrls(
      dmRelays,
      readRelays,
      poolRelayUrls,
      DEFAULT_RELAYS,
    );
    if (allRelays.length > 0) {
      const relaySet = NDKRelaySet.fromRelayUrls(allRelays, ndk, true);
      const pub = wrap.publish(relaySet, 5000);
      const timeout = new Promise<void>((r) => setTimeout(r, 5000));
      await Promise.race([pub, timeout]);
      return;
    }
  } catch {
    // Fall through to default publish
  }

  const pub = wrap.publish(undefined, 5000);
  const timeout = new Promise<void>((r) => setTimeout(r, 5000));
  await Promise.race([pub, timeout]);
}

// --- DM Relay Preferences (Kind 10050) ---

const _dmRelayCache = new Map<
  string,
  { relays: string[]; fetchedAt: number }
>();
const DM_RELAY_CACHE_TTL = 5 * 60_000;

export async function fetchDMRelays(pubkey: string): Promise<string[]> {
  const cached = _dmRelayCache.get(pubkey);
  if (cached && Date.now() - cached.fetchedAt < DM_RELAY_CACHE_TTL) {
    return cached.relays;
  }

  const events = await fetchEvents(
    {
      kinds: [DM_RELAY_KIND],
      authors: [pubkey],
      limit: 5,
    },
    {
      relayUrls: mergeRelayUrls(getRelayUrls(), DEFAULT_RELAYS, METADATA_RELAYS),
      timeoutMs: 6000,
    },
  );

  if (events.length === 0) {
    _dmRelayCache.set(pubkey, { relays: [], fetchedAt: Date.now() });
    return [];
  }

  const latest = events.sort(
    (a, b) => (b.created_at || 0) - (a.created_at || 0),
  )[0];

  const relays = latest.tags
    .filter((t) => t[0] === "relay" && t[1])
    .map((t) => t[1]);

  _dmRelayCache.set(pubkey, { relays, fetchedAt: Date.now() });
  return relays;
}

/**
 * Check if a pubkey supports NIP-17 (has kind 10050 relays published).
 */
export async function supportsNip17(pubkey: string): Promise<boolean> {
  const relays = await fetchDMRelays(pubkey);
  return relays.length > 0;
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
    if (_processedIds.has(event.id)) return;
    _processedIds.add(event.id);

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
