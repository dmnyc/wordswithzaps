import { describe, expect, it } from "vitest";
import {
  canDeclareAbandoned,
  IDLE_HIDE_DAYS,
  isIdleGame,
} from "../../src/utils/gameDecay";

const DAY = 86400;
const now = 1_800_000_000;

describe("isIdleGame", () => {
  it("is false for a game that moved recently", () => {
    expect(isIdleGame(now - 5 * DAY, now)).toBe(false);
  });

  it("is false just before the cutoff and true at it", () => {
    expect(isIdleGame(now - IDLE_HIDE_DAYS * DAY + 60, now)).toBe(false);
    expect(isIdleGame(now - IDLE_HIDE_DAYS * DAY, now)).toBe(true);
  });

  it("only hides games that can already be declared abandoned", () => {
    // Every idle game is past the 14-day abandon threshold.
    const updatedAt = now - IDLE_HIDE_DAYS * DAY;
    expect(isIdleGame(updatedAt, now)).toBe(true);
    expect(canDeclareAbandoned(updatedAt, now)).toBe(true);
  });
});
