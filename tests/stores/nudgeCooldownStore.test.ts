import { beforeEach, describe, expect, it } from "vitest";
import {
  clearUserNudge,
  formatNudgeCooldown,
  getNudgeCooldownRemainingMs,
  isUserOnNudgeCooldown,
  NUDGE_COOLDOWN_MS,
  recordUserNudge,
  subscribeToNudgeCooldowns,
} from "../../src/stores/nudgeCooldownStore";

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

describe("nudgeCooldownStore", () => {
  const ME = "aaaa".repeat(16);
  const OTHER_ME = "cccc".repeat(16);
  const OPP = "bbbb".repeat(16);
  const T0 = 1_765_000_000_000;

  beforeEach(() => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
    });
    // Reset in-memory cache by switching owner
    clearUserNudge(ME, OPP, T0);
    clearUserNudge(OTHER_ME, OPP, T0);
  });

  it("blocks nudging the same opponent for 24 hours and unlocks at 24h", () => {
    expect(isUserOnNudgeCooldown(ME, OPP, T0)).toBe(false);
    expect(getNudgeCooldownRemainingMs(ME, OPP, T0)).toBe(0);

    recordUserNudge(ME, OPP, T0);

    expect(isUserOnNudgeCooldown(ME, OPP, T0)).toBe(true);
    expect(getNudgeCooldownRemainingMs(ME, OPP, T0)).toBe(NUDGE_COOLDOWN_MS);

    // Case-insensitive pubkey matching
    expect(isUserOnNudgeCooldown(ME.toUpperCase(), OPP.toUpperCase(), T0 + 1000)).toBe(true);

    // Still locked at 23h 59m 59s
    expect(getNudgeCooldownRemainingMs(ME, OPP, T0 + NUDGE_COOLDOWN_MS - 1000)).toBe(1000);
    expect(isUserOnNudgeCooldown(ME, OPP, T0 + NUDGE_COOLDOWN_MS - 1000)).toBe(true);

    // Unlocked right at 24h
    expect(getNudgeCooldownRemainingMs(ME, OPP, T0 + NUDGE_COOLDOWN_MS)).toBe(0);
    expect(isUserOnNudgeCooldown(ME, OPP, T0 + NUDGE_COOLDOWN_MS)).toBe(false);
  });

  it("scopes cooldowns per signed-in user and notifies subscribers", () => {
    let calls = 0;
    const unsub = subscribeToNudgeCooldowns(() => {
      calls += 1;
    });

    recordUserNudge(ME, OPP, T0);
    expect(calls).toBe(1);
    expect(isUserOnNudgeCooldown(ME, OPP, T0)).toBe(true);
    expect(isUserOnNudgeCooldown(OTHER_ME, OPP, T0)).toBe(false);

    clearUserNudge(ME, OPP, T0);
    expect(calls).toBe(2);
    expect(isUserOnNudgeCooldown(ME, OPP, T0)).toBe(false);

    unsub();
  });

  it("formats remaining cooldown durations cleanly", () => {
    expect(formatNudgeCooldown(0)).toBe("now");
    expect(formatNudgeCooldown(30_000)).toBe("1m");
    expect(formatNudgeCooldown(45 * 60_000)).toBe("45m");
    expect(formatNudgeCooldown(3 * 3_600_000)).toBe("3h");
    expect(formatNudgeCooldown(23 * 3_600_000 + 15 * 60_000)).toBe("23h 15m");
    expect(formatNudgeCooldown(23 * 3_600_000 + 15 * 60_000, { compact: true })).toBe("24h");
    expect(formatNudgeCooldown(18 * 60_000, { compact: true })).toBe("18m");
  });
});
