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
});
