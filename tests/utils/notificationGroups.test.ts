import { describe, expect, it } from "vitest";
import { dayLabel, groupNotifications } from "../../src/utils/notificationGroups";
import type { Notification } from "../../src/stores/notificationStore";

const NOW = new Date(2026, 11, 8, 15, 0, 0); // Tue Dec 8 2026, 3 pm local
const at = (daysAgo: number, hour = 12) =>
  Math.floor(new Date(2026, 11, 8 - daysAgo, hour).getTime() / 1000);

const n = (over: Partial<Notification>): Notification => ({
  id: Math.random().toString(36).slice(2),
  type: "zap",
  fromPubkey: "a",
  createdAt: at(0),
  read: true,
  ...over,
});

describe("dayLabel", () => {
  it("names recent days and dates further back", () => {
    expect(dayLabel(at(0, 1), NOW)).toBe("Today");
    expect(dayLabel(at(1, 23), NOW)).toBe("Yesterday");
    expect(dayLabel(at(3), NOW)).toBe(
      new Date(2026, 11, 5).toLocaleDateString(undefined, { weekday: "long" }),
    );
    expect(dayLabel(at(30), NOW)).toBe(
      new Date(2026, 10, 8).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    );
  });
});

describe("groupNotifications", () => {
  it("groups by person, most recent conversation first, items split by day", () => {
    const groups = groupNotifications(
      [
        n({ fromPubkey: "alice", createdAt: at(2), amount: 21 }),
        n({ fromPubkey: "bob", createdAt: at(0, 9), type: "thread", gameId: "g2", read: false }),
        n({ fromPubkey: "alice", createdAt: at(0, 14), type: "thread", gameId: "g1", read: false }),
        n({ fromPubkey: "alice", createdAt: at(0, 10), amount: 100, gameId: "g1" }),
      ],
      NOW,
    );

    expect(groups.map((g) => g.pubkey)).toEqual(["alice", "bob"]);
    const alice = groups[0];
    expect(alice.unread).toBe(1);
    expect(alice.zapCount).toBe(2);
    expect(alice.zapTotal).toBe(121);
    expect(alice.postCount).toBe(1);
    expect(alice.gameIds).toEqual(["g1"]);
    expect(alice.days.map((d) => [d.label, d.items.length])).toEqual([
      ["Today", 2],
      [dayLabel(at(2), NOW), 1],
    ]);
    expect(alice.days[0].items[0].type).toBe("thread");
  });
});
