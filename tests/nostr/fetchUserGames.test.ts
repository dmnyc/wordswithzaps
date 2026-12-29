import { describe, expect, it, vi } from "vitest";
import { GAME_D_TAG_PREFIX } from "../../src/types/nostr";

const ME = "a".repeat(64);
const OPP = "b".repeat(64);
const ev = (id: string, gameId: string, created_at: number) => ({
  id,
  pubkey: OPP,
  created_at,
  content: `enc-${gameId}`,
  tags: [
    ["d", `${GAME_D_TAG_PREFIX}${gameId}`],
    ["p", ME],
    ["p", OPP],
  ],
});

vi.mock("../../src/nostr/client", async (orig) => ({
  ...(await orig<typeof import("../../src/nostr/client")>()),
  getDiscoveryRelayUrls: vi.fn(async () => ["wss://relay.one", "wss://relay.two"]),
  fetchEvents: vi.fn(async (filter: { authors?: string[]; "#p"?: string[]; "#d"?: string[] }) =>
    filter["#p"] ? [ev("e1", "g1", 100), ev("e2", "g2", 200)] : [],
  ),
}));

vi.mock("../../src/nostr/encryption", () => ({
  decryptGameState: vi.fn(async (_sender: string, content: string) => ({
    meta: { status: content === "enc-g1" ? "completed" : "active", playerOne: OPP, playerTwo: ME },
    turn: { index: 3, activePlayer: ME },
    scoring: { p1Score: 10, p2Score: 20 },
  })),
}));

describe("fetchUserGames", () => {
  it("reports the relays it used and games as their state comes in", async () => {
    const { fetchUserGames } = await import("../../src/nostr/games");
    const relays: string[][] = [];
    const updates: string[][] = [];
    const games = await fetchUserGames(ME, 200, [], {
      onRelays: (r) => relays.push(r),
      onUpdate: (g) => updates.push(g.map((x) => `${x.gameId}:${x.status}`)),
    });
    expect(relays).toEqual([["wss://relay.one", "wss://relay.two"]]);
    expect(games.map((g) => `${g.gameId}:${g.status}`)).toEqual(["g2:active", "g1:completed"]);
    // The update timer is canceled once everything is in; the final list wins.
    expect(updates.every((u) => u.every((x) => !x.endsWith(":undefined")))).toBe(true);
  });

  it("skips Step 2 #d queries and opponent relay lookups for cached idle games", async () => {
    const client = await import("../../src/nostr/client");
    const { fetchUserGames } = await import("../../src/nostr/games");
    const fetchEventsMock = vi.mocked(client.fetchEvents);
    const getRelaysMock = vi.mocked(client.getDiscoveryRelayUrls);
    fetchEventsMock.mockClear();
    getRelaysMock.mockClear();

    const nowSec = Math.floor(Date.now() / 1000);
    const idleTime = nowSec - 45 * 86400;
    const activeTime = nowSec - 600;
    const IDLE_OPP = "c".repeat(64);

    fetchEventsMock.mockImplementation(async (filter) => {
      if (filter["#p"]) {
        return [
          {
            id: "ev-idle",
            pubkey: IDLE_OPP,
            created_at: idleTime,
            content: "enc-idle",
            tags: [
              ["d", `${GAME_D_TAG_PREFIX}idle-game`],
              ["p", ME],
              ["p", IDLE_OPP],
            ],
          },
          {
            id: "ev-active",
            pubkey: OPP,
            created_at: activeTime,
            content: "enc-active",
            tags: [
              ["d", `${GAME_D_TAG_PREFIX}active-game`],
              ["p", ME],
              ["p", OPP],
            ],
          },
        ] as never;
      }
      return [];
    });

    const cached = [
      {
        gameId: "idle-game",
        eventId: "ev-idle",
        opponentPubkey: IDLE_OPP,
        players: [ME, IDLE_OPP],
        updatedAt: idleTime,
        status: "active" as const,
        activePlayer: IDLE_OPP,
      },
    ];

    const games = await fetchUserGames(ME, 200, cached);
    expect(games.map((g) => g.gameId)).toEqual(["active-game", "idle-game"]);

    // Step 2 #d query only asks for active-game, not cached idle-game.
    const dCalls = fetchEventsMock.mock.calls.filter(([f]) => Boolean(f["#d"]));
    expect(dCalls).toHaveLength(1);
    expect(dCalls[0][0]["#d"]).toEqual([`${GAME_D_TAG_PREFIX}active-game`]);

    // Opponent NIP-65 lookup includes only active opponent, never the idle opponent.
    const opponentCalls = getRelaysMock.mock.calls.filter(([pks]) => (pks?.length ?? 0) > 1);
    expect(opponentCalls).toEqual([[[ME, OPP]]]);
  });

  it("shows the later turn when the player who made it has a slow clock", async () => {
    const client = await import("../../src/nostr/client");
    const encryption = await import("../../src/nostr/encryption");
    const { fetchUserGames } = await import("../../src/nostr/games");
    const now = Math.floor(Date.now() / 1000);
    const mine = { ...ev("skew-mine", "skew", now), pubkey: ME, content: "turn-4" };
    const theirs = { ...ev("skew-theirs", "skew", now - 90), content: "turn-5" };
    vi.mocked(client.fetchEvents).mockImplementation(
      async (filter) => (filter["#p"] ? [mine, theirs] : []) as never,
    );
    const read = vi.mocked(encryption.decryptGameState);
    read.mockClear();
    read.mockImplementation(async (_from, content) => ({
      meta: { status: "active", playerOne: OPP, playerTwo: ME },
      turn: { index: Number(content.slice(5)), activePlayer: ME, lastMoveHash: "" },
      scoring: { p1Score: 10, p2Score: 20 },
      tileBag: [],
    }) as never);
    const first = await fetchUserGames(ME, 200, []);
    expect(first.map((g) => [g.eventId, g.turnIndex])).toEqual([["skew-theirs", 5]]);
    const again = await fetchUserGames(ME, 200, first);
    expect(again.map((g) => [g.eventId, g.turnIndex])).toEqual([["skew-theirs", 5]]);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
