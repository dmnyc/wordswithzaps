import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchEvents = vi.hoisted(() => vi.fn());
vi.mock("../../src/nostr/client", () => ({
  fetchEvents,
  getCurrentUser: () => null,
  getNDK: vi.fn(),
  createEvent: vi.fn(),
  publishEvent: vi.fn(),
}));

const ME = "a".repeat(64);
const KEITH = "b".repeat(64);
const KEITHY = "c".repeat(64);
const STRANGER = "d".repeat(64);

const kind0 = (pubkey: string, content: Record<string, unknown>, created_at = 1) => ({
  kind: 0,
  pubkey,
  created_at,
  content: JSON.stringify(content),
});

describe("follow profiles for @mentions", () => {
  let store: Record<string, string>;

  beforeEach(() => {
    vi.resetModules();
    fetchEvents.mockReset();
    store = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    });
  });

  async function load(follows: string[]) {
    const moderation = await import("../../src/stores/moderationStore");
    moderation.setModeration(ME, [], follows);
    return import("../../src/nostr/followProfiles");
  }

  it("matches only people you follow, best match first, from their newest profile", async () => {
    fetchEvents.mockResolvedValue([
      kind0(KEITH, { name: "old name" }, 1),
      kind0(KEITH, { display_name: "Keith" }, 2),
      kind0(KEITHY, { name: "Keithy" }),
      kind0(STRANGER, { name: "keith" }),
    ]);
    const fp = await load([KEITH, KEITHY]);

    await fp.ensureFollowProfiles();

    expect(fp.searchFollowProfiles("keith", 8).map((p) => p.pubkey)).toEqual([KEITH, KEITHY]);
    expect(fp.searchFollowProfiles("old", 8)).toEqual([]);
  });

  it("keeps the list on this device and does not refetch it on every search", async () => {
    fetchEvents.mockResolvedValue([kind0(KEITH, { name: "Keith" })]);
    let fp = await load([KEITH]);
    await fp.ensureFollowProfiles();
    await fp.ensureFollowProfiles();
    expect(fetchEvents).toHaveBeenCalledTimes(1);

    // A fresh page load: answered from storage, no network.
    vi.resetModules();
    fp = await load([KEITH]);
    await fp.ensureFollowProfiles();
    expect(fetchEvents).toHaveBeenCalledTimes(1);
    expect(fp.searchFollowProfiles("kei", 8).map((p) => p.pubkey)).toEqual([KEITH]);
  });

  it("does not treat relays that never answered as an empty follow list", async () => {
    fetchEvents.mockResolvedValue([]);
    const fp = await load([KEITH]);
    await fp.ensureFollowProfiles();
    expect(Object.keys(store)).toEqual([]);
    expect(fp.searchFollowProfiles("keith", 8)).toEqual([]);
  });
});
