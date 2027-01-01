import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn<(id: string, hint?: string) => Promise<{ players: string[] } | null>>(),
  cached: [] as { gameId: string; players: string[] }[],
}));
vi.mock("../../src/nostr/games", () => ({
  fetchGamePlayers: mocks.fetch,
  loadCachedGames: () => mocks.cached,
}));
import { findMyOpponent } from "../../src/utils/findMyOpponent";

beforeEach(() => {
  mocks.fetch.mockReset().mockResolvedValue(null);
  mocks.cached = [];
});

describe("findMyOpponent", () => {
  it("names who you play, even from the saved list when relays don't answer", async () => {
    mocks.fetch.mockResolvedValueOnce({ players: ["me", "nami"] });
    expect((await findMyOpponent("g", "me")).opponent).toBe("nami");
    mocks.fetch.mockRejectedValueOnce(new Error("offline"));
    mocks.cached = [{ gameId: "g", players: ["zoro", "me"] }];
    expect((await findMyOpponent("g", "me")).opponent).toBe("zoro");
  });

  it("tells someone else's game from one it can't find", async () => {
    mocks.fetch.mockResolvedValueOnce({ players: ["nami", "zoro"] });
    expect(await findMyOpponent("g", "me")).toEqual({ players: ["nami", "zoro"], opponent: null });
    expect(await findMyOpponent("g", "me")).toEqual({ players: null, opponent: null });
  });
});
