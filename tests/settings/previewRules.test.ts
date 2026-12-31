import { describe, expect, it } from "vitest";
import { newGamesUseComments, nudgesWithoutWaiting } from "../../src/settings/previewRules";
import {
  getNudgeCooldownRemainingMs,
  NUDGE_COOLDOWN_MS,
  recordUserNudge,
} from "../../src/stores/nudgeCooldownStore";

const ME = "a".repeat(64);
const THEM = "b".repeat(64);

describe("what a preview does differently", () => {
  it("is only on previews, never on the live site", () => {
    for (const rule of [newGamesUseComments, nudgesWithoutWaiting]) {
      expect(rule("preview")).toBe(true);
      for (const env of ["production", "development", "", undefined]) expect(rule(env)).toBe(false);
    }
  });

  it("keeps the 24-hour wait between nudges everywhere else", () => {
    recordUserNudge(ME, THEM, 1000);
    expect(getNudgeCooldownRemainingMs(ME, THEM, 1000)).toBe(NUDGE_COOLDOWN_MS);
    expect(getNudgeCooldownRemainingMs(ME, THEM, 1000, true)).toBe(0);
  });
});
