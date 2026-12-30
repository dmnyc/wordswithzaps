import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchEvents = vi.hoisted(() => vi.fn());
vi.mock("../../src/nostr/client", () => ({
  fetchEvents,
  getCurrentUser: () => null,
  getNDK: vi.fn(),
  createEvent: vi.fn(),
  publishEvent: vi.fn(),
}));

import type { GameSummary } from "../../src/nostr/games";
import { forgetRecentPlayers, loadRecentPlayers, pickSuggestions, shuffled } from "../../src/nostr/players";

const key = (c: string) => c.repeat(64);
const ME = key("a");
const game = (opponent: string, status: GameSummary["status"], updatedAt: number): GameSummary => ({
  gameId: `${opponent[0]}${updatedAt}`,
  opponentPubkey: opponent,
  players: [ME, opponent],
  updatedAt,
  eventId: "e",
  status,
});
const pick = (o: Partial<Parameters<typeof pickSuggestions>[0]>) =>
  pickSuggestions({ me: ME, games: [], follows: null, muted: new Set(), players: [], ...o }).map(
    (s) => `${s.pubkey[0]} ${s.reason}`,
  );

describe("who to suggest", () => {
  it("puts past opponents first, then follows who play, then recent players", () => {
    expect(
      pick({
        games: [game(key("b"), "completed", 1), game(key("c"), "completed", 2), game(key("c"), "completed", 1)],
        follows: new Set([key("e"), key("9")]),
        players: [key("d"), key("e"), key("b")],
      }),
    ).toEqual(["c played", "b played", "e follow", "d recent"]);
  });

  it("never offers you, people you muted, or people you have an open game with", () => {
    expect(
      pick({
        games: [game(key("b"), "completed", 5), game(key("b"), "active", 6), game(key("c"), "active", 1)],
        muted: new Set([key("d")]),
        players: [ME, key("b"), key("c"), key("d"), key("e")],
      }),
    ).toEqual(["e recent"]);
  });

  it("doesn't count abandoned or deleted games as played", () => {
    expect(pick({ games: [game(key("b"), "abandoned", 1), game(key("c"), "deleted", 1)] })).toEqual([]);
  });

  it("stops at five, with room for new people among many past opponents", () => {
    const games = ["1", "2", "3", "4", "5", "6"].map((c, i) => game(key(c), "completed", 10 - i));
    expect(pick({ games, players: [key("d")] })).toEqual(["1 played", "2 played", "3 played", "d recent", "4 played"]);
  });

  it("shuffles without losing anyone", () => {
    expect(shuffled([1, 2, 3, 4], () => 0)).toEqual([2, 3, 4, 1]);
    expect(shuffled([1, 2, 3, 4]).sort()).toEqual([1, 2, 3, 4]);
  });
});

describe("recent players", () => {
  let store: Record<string, string>;
  const post = (pubkey: string, client = "Words With Zaps") => ({
    kind: 1, pubkey, created_at: 5, content: "", tags: [["t", "wordswithzaps"], ["client", client]],
  });
  const profile = (pubkey: string, content: object) => ({
    kind: 0, pubkey, created_at: 1, tags: [], content: JSON.stringify(content),
  });
  const answer = (posts: object[], profiles: object[]) =>
    fetchEvents.mockImplementation(async (f: { kinds: number[] }) => (f.kinds[0] === 1 ? posts : profiles));

  beforeEach(() => {
    fetchEvents.mockReset();
    forgetRecentPlayers();
    store = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => { store[k] = v; },
      removeItem: (k: string) => { delete store[k]; },
    });
  });

  it("are people who posted from the app and have a name, not generated accounts", async () => {
    answer(
      [post(key("b")), post(key("b")), post(key("c"), "Other"), post(key("d")), post(key("e"))],
      [profile(key("b"), { name: "bea" }), profile(key("d"), { name: "Quiet Sonnet", wwz_anonymous: true }), profile(key("e"), {})],
    );
    expect((await loadRecentPlayers()).map((p) => p.name)).toEqual(["bea"]);
    const asked = fetchEvents.mock.calls.find(([f]) => f.kinds[0] === 0)![0];
    expect(asked.authors).toEqual([key("b"), key("d"), key("e")]);
  });

  it("are kept on this device, and asked for once", async () => {
    answer([post(key("b"))], [profile(key("b"), { name: "bea" })]);
    await Promise.all([loadRecentPlayers(), loadRecentPlayers()]);
    forgetRecentPlayers();
    expect(await loadRecentPlayers()).toHaveLength(1);
    expect(fetchEvents).toHaveBeenCalledTimes(2);
  });

  it("aren't remembered as empty when no relay answers", async () => {
    fetchEvents.mockRejectedValueOnce(new Error("offline"));
    expect(await loadRecentPlayers()).toEqual([]);
    answer([post(key("b"))], [profile(key("b"), { name: "bea" })]);
    expect(await loadRecentPlayers()).toHaveLength(1);
  });
});
