import { describe, expect, it } from "vitest";
import { turnGone } from "../../src/hooks/useGame";
import type { GameState } from "../../src/types/game";

const state = (index: number, activePlayer: string, status = "active") =>
  ({ turn: { index, activePlayer }, meta: { status } }) as unknown as GameState;

describe("turnGone", () => {
  it("is when our turn was played somewhere else, or the game ended", () => {
    expect(turnGone(state(4, "me"), state(5, "them"), "me")).toBe(true);
    // Played there and already answered.
    expect(turnGone(state(4, "me"), state(6, "me"), "me")).toBe(true);
    expect(turnGone(state(4, "me"), state(4, "me", "abandoned"), "me")).toBe(true);
  });

  it("isn't the other player's move, or the same turn sent again", () => {
    expect(turnGone(state(5, "them"), state(6, "me"), "me")).toBe(false);
    expect(turnGone(state(1, "me"), state(1, "me"), "me")).toBe(false);
  });
});
