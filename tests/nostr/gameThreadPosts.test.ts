import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/nostr/share", () => ({
  findGameIdForThreadRoot: (rootId: string) => (rootId === "c".repeat(64) ? "known-game" : undefined),
}));

import { classifyGameThreadPost } from "../../src/nostr/zapReceipts";
import { GAME_D_TAG_PREFIX, GAME_KIND } from "../../src/types/nostr";

const P1 = "a".repeat(64);
const ROOT = "b".repeat(64);
const ADDRESS = `${GAME_KIND}:${P1}:${GAME_D_TAG_PREFIX}game-1`;

describe("classifyGameThreadPost: only game threads reach the bell", () => {
  it("accepts a post that names a game", () => {
    const r = classifyGameThreadPost([["a", ADDRESS], ["p", P1]], "x".repeat(64), P1);
    expect(r).toMatchObject({ isGamePost: true, gameId: "game-1", gameAddress: ADDRESS });
  });

  it("accepts a reply to a thread root this device knows is a game", () => {
    const r = classifyGameThreadPost([["e", "c".repeat(64), "", "root"]], "x".repeat(64), P1);
    expect(r).toMatchObject({ isGamePost: true, gameId: "known-game" });
  });

  it("rejects a hashtag-only mention", () => {
    const r = classifyGameThreadPost([["t", "wordswithzaps"], ["p", P1]], "x".repeat(64), P1);
    expect(r.isGamePost).toBe(false);
    expect(r.rootId).toBeUndefined(); // nothing to look up: not a reply
  });

  it("leaves a reply to an unknown root for a lookup", () => {
    const r = classifyGameThreadPost([["e", ROOT, "wss://relay.example", "root"]], "x".repeat(64), P1);
    expect(r).toMatchObject({ isGamePost: false, rootId: ROOT, rootRelay: "wss://relay.example" });
  });

  it("ignores an `a` tag for something that isn't a game", () => {
    const r = classifyGameThreadPost([["a", `30023:${P1}:my-article`]], "x".repeat(64), P1);
    expect(r.isGamePost).toBe(false);
  });
});
