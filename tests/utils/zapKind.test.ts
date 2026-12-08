import { describe, expect, it } from "vitest";
import { zapKindOf } from "../../src/utils/zapKind";

const OPPONENTS = new Set(["alice"]);

describe("zapKindOf", () => {
  it("a zap that names a game is a game zap, whoever sent it", () => {
    expect(zapKindOf({ gameId: "g1", pubkey: "alice" }, OPPONENTS)).toBe("game");
    expect(zapKindOf({ gameId: "g1", pubkey: "stranger" }, OPPONENTS)).toBe("game");
  });

  it("an untagged zap from someone you've played is from an opponent", () => {
    expect(zapKindOf({ pubkey: "alice" }, OPPONENTS)).toBe("opponent");
  });

  it("anything else is a plain zap", () => {
    expect(zapKindOf({ pubkey: "stranger" }, OPPONENTS)).toBe("other");
    expect(zapKindOf({}, OPPONENTS)).toBe("other");
  });
});
