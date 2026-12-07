import { describe, it, expect, beforeEach, vi } from "vitest";

const mockFetchEvents = vi.fn();
const mockFetchUserRelays = vi.fn();
const mockDecryptDirectMessage = vi.fn();

vi.mock("../../src/nostr/client", () => ({
  getNDK: () => ({
    signer: null,
    pool: { relays: new Map() },
  }),
  getCurrentUser: () => null,
  createEvent: vi.fn(),
  publishEvent: vi.fn(),
  subscribeToEvents: vi.fn(() => ({ unsubscribe: vi.fn() })),
  fetchEvents: (...args: unknown[]) => mockFetchEvents(...args),
  fetchUserRelays: (...args: unknown[]) => mockFetchUserRelays(...args),
  fetchUserRelayList: vi.fn().mockResolvedValue([]),
  fetchUserReadRelays: vi.fn().mockResolvedValue([]),
  getRelayUrls: () => ["wss://relay.damus.io"],
  mergeRelayUrls: (...lists: string[][]) =>
    Array.from(new Set(lists.flat().filter(Boolean))),
  onUserRelaysLoaded: vi.fn(() => () => {}),
}));

vi.mock("../../src/nostr/encryption", () => ({
  encryptDirectMessage: vi.fn(),
  decryptDirectMessage: (...args: unknown[]) =>
    mockDecryptDirectMessage(...args),
  decryptMessage: vi.fn(),
}));

import { addMessage } from "../../src/stores/dmStore";
import {
  addNotification,
  addNotifications,
  clearNotifications,
  getNotifications,
  getUnreadCount,
} from "../../src/stores/notificationStore";
import { fetchDMHistory, syncDMNotifications } from "../../src/nostr/dm";

const ME = "a".repeat(64);
const ALICE = "b".repeat(64);
const BOB = "c".repeat(64);

describe("DM notifications & top menu history sync", () => {
  beforeEach(() => {
    clearNotifications();
    vi.clearAllMocks();
    mockFetchUserRelays.mockResolvedValue({ read: [], write: [], all: [] });
  });

  it("syncDMNotifications backfills cached incoming DMs as read without inflating unread badge", () => {
    // Existing unread notification from live subscription
    addNotification({
      id: "dm_live_1",
      type: "dm",
      fromPubkey: ALICE,
      content: "Recent live message",
      conversationPubkey: ALICE,
      createdAt: 3000,
      read: false,
    });

    // Cached historical messages in dmStore (including sent + received)
    addMessage(
      {
        id: "live_1",
        fromPubkey: ALICE,
        toPubkey: ME,
        content: "Recent live message",
        createdAt: 3000,
        protocol: "nip04",
      },
      false,
      { silent: true },
    );
    addMessage(
      {
        id: "hist_1",
        fromPubkey: ALICE,
        toPubkey: ME,
        content: "Older message from Alice",
        createdAt: 1000,
        protocol: "nip04",
      },
      false,
      { silent: true },
    );
    addMessage(
      {
        id: "hist_sent",
        fromPubkey: ME,
        toPubkey: ALICE,
        content: "My own reply",
        createdAt: 1500,
        protocol: "nip04",
      },
      true,
      { silent: true },
    );
    addMessage(
      {
        id: "hist_2",
        fromPubkey: BOB,
        toPubkey: ME,
        content: "Older message from Bob",
        createdAt: 2000,
        protocol: "nip04",
      },
      false,
      { silent: true },
    );

    syncDMNotifications(ME);

    const notifs = getNotifications().filter((n) => n.type === "dm");
    expect(notifs.map((n) => n.id)).toEqual([
      "dm_live_1",
      "dm_hist_2",
      "dm_hist_1",
    ]);
    // Only the original live notification stays unread
    expect(getUnreadCount()).toBe(1);
    expect(notifs.find((n) => n.id === "dm_live_1")?.read).toBe(false);
    expect(notifs.find((n) => n.id === "dm_hist_2")?.read).toBe(true);
    expect(notifs.find((n) => n.id === "dm_hist_1")?.read).toBe(true);
  });

  it("fetchDMHistory populates notificationStore with historical incoming DMs marked read", async () => {
    mockFetchEvents.mockImplementation(
      async (filter: { kinds?: number[]; "#p"?: string[]; authors?: string[] }) => {
        if (filter.kinds?.includes(4) && filter["#p"]) {
          return [
            {
              id: "fetched_old_1",
              pubkey: BOB,
              created_at: 1100,
              content: "enc1",
              tags: [["p", ME]],
            },
            {
              id: "fetched_old_2",
              pubkey: ALICE,
              created_at: 2100,
              content: "enc2",
              tags: [["p", ME]],
            },
          ];
        }
        if (filter.kinds?.includes(4) && filter.authors) {
          return [
            {
              id: "fetched_sent_1",
              pubkey: ME,
              created_at: 2200,
              content: "enc3",
              tags: [["p", ALICE]],
            },
          ];
        }
        return [];
      },
    );

    mockDecryptDirectMessage.mockImplementation(
      async (_pk: string, content: string) => `decrypted:${content}`,
    );

    await fetchDMHistory(ME);

    const dmNotifs = getNotifications().filter((n) => n.type === "dm");
    expect(dmNotifs.map((n) => n.id)).toEqual([
      "dm_fetched_old_2",
      "dm_fetched_old_1",
    ]);
    expect(dmNotifs.every((n) => n.read)).toBe(true);
    expect(getUnreadCount()).toBe(0);
  });

  it("caps zaps and DMs independently so many zaps never evict DM history", () => {
    const zaps = Array.from({ length: 180 }, (_, i) => ({
      id: `zap_${i}`,
      type: "zap" as const,
      fromPubkey: ALICE,
      amount: 21,
      createdAt: 5000 + i,
      read: true,
    }));
    const oldDm = {
      id: "dm_ancient",
      type: "dm" as const,
      fromPubkey: BOB,
      content: "Old DM before zap storm",
      conversationPubkey: BOB,
      createdAt: 100,
      read: true,
    };

    addNotifications([...zaps, oldDm]);

    const all = getNotifications();
    expect(all.filter((n) => n.type === "zap")).toHaveLength(150);
    expect(all.some((n) => n.id === "dm_ancient")).toBe(true);
  });
});
