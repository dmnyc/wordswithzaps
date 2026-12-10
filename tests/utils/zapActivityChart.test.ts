import { describe, expect, it } from "vitest";
import {
  buildSmoothSplinePaths,
  buildZapChartSeries,
  formatCompactSats,
} from "../../src/utils/zapActivityChart";
import type { Notification } from "../../src/stores/notificationStore";

const NOW = new Date(2026, 11, 8, 15, 30, 0); // Tue Dec 8 2026, 3:30 PM local
const NOW_SEC = Math.floor(NOW.getTime() / 1000);

const notif = (over: Partial<Notification>): Notification => ({
  id: Math.random().toString(36).slice(2),
  type: "zap",
  fromPubkey: "alice",
  createdAt: NOW_SEC,
  read: true,
  ...over,
});

describe("buildZapChartSeries", () => {
  it("buckets zaps into 24 hourly slots and excludes older zaps and thread posts", () => {
    const items: Notification[] = [
      notif({ amount: 21, createdAt: NOW_SEC - 10 * 60 }), // current hour (bucket 23)
      notif({ amount: 100, createdAt: NOW_SEC - 20 * 60 }), // current hour (bucket 23)
      notif({ amount: 50, createdAt: NOW_SEC - 3 * 3600 }), // 3h ago (bucket 20)
      notif({ amount: 500, createdAt: NOW_SEC - 23 * 3600 }), // oldest included hour (bucket 0)
      notif({ amount: 999, createdAt: NOW_SEC - 25 * 3600 }), // outside 24h window
      notif({ type: "thread", content: "your turn", createdAt: NOW_SEC - 5 * 60 }), // non-zap
    ];

    const series = buildZapChartSeries(items, "24h", NOW_SEC);
    expect(series.buckets).toHaveLength(24);
    expect(series.buckets[23].label).toBe("Now");
    expect(series.buckets[23].count).toBe(2);
    expect(series.buckets[23].sats).toBe(121);
    expect(series.buckets[20].count).toBe(1);
    expect(series.buckets[20].sats).toBe(50);
    expect(series.buckets[0].count).toBe(1);
    expect(series.buckets[0].sats).toBe(500);
    expect(series.totalCount).toBe(4);
    expect(series.totalSats).toBe(671);
    expect(series.maxCount).toBe(2);
    expect(series.maxSats).toBe(500);
  });

  it("buckets zaps across the last 7 local calendar days", () => {
    const atDaysAgo = (daysAgo: number, hour = 12) =>
      Math.floor(new Date(2026, 11, 8 - daysAgo, hour, 0, 0).getTime() / 1000);

    const items: Notification[] = [
      notif({ amount: 21, createdAt: atDaysAgo(0, 9) }), // today (idx 6)
      notif({ amount: 42, createdAt: atDaysAgo(0, 14) }), // today (idx 6)
      notif({ amount: 100, createdAt: atDaysAgo(1, 20) }), // yesterday (idx 5)
      notif({ amount: 250, createdAt: atDaysAgo(6, 8) }), // 6 days ago (idx 0)
      notif({ amount: 1000, createdAt: atDaysAgo(7, 23) }), // 7 days ago -> excluded
      notif({ type: "thread", content: "gg", createdAt: atDaysAgo(0, 10) }),
    ];

    const series = buildZapChartSeries(items, "7d", NOW_SEC);
    expect(series.buckets).toHaveLength(7);
    expect(series.buckets[6].fullLabel).toBe("Today");
    expect(series.buckets[5].fullLabel).toBe("Yesterday");
    expect(series.buckets.map((b) => b.count)).toEqual([1, 0, 0, 0, 0, 1, 2]);
    expect(series.buckets.map((b) => b.sats)).toEqual([250, 0, 0, 0, 0, 100, 63]);
    expect(series.totalCount).toBe(4);
    expect(series.totalSats).toBe(413);
    expect(series.maxCount).toBe(2);
  });
});

describe("buildSmoothSplinePaths", () => {
  it("builds valid SVG cubic bezier line and closed area paths without overshoot", () => {
    const pts = [
      { x: 0, y: 80 },
      { x: 50, y: 80 },
      { x: 100, y: 20 },
      { x: 150, y: 80 },
    ];
    const { linePath, areaPath } = buildSmoothSplinePaths(pts, 80);
    expect(linePath.startsWith("M 0 80")).toBe(true);
    expect(linePath).toContain(" C ");
    expect(linePath).not.toContain("NaN");
    expect(areaPath.endsWith("L 150 80 L 0 80 Z")).toBe(true);

    // Every Y coordinate in the cubic segments stays within [20, 80] (no undershoot below baseline).
    const coords = linePath.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const yValues = coords.filter((_, idx) => idx % 2 === 1);
    for (const y of yValues) {
      expect(y).toBeGreaterThanOrEqual(20);
      expect(y).toBeLessThanOrEqual(80);
    }
  });
});

describe("formatCompactSats", () => {
  it("formats small, thousand, and million sat amounts compactly", () => {
    expect(formatCompactSats(21)).toBe("21");
    expect(formatCompactSats(1500)).toBe("1.5k");
    expect(formatCompactSats(12400)).toBe("12k");
    expect(formatCompactSats(2_500_000)).toBe("2.5M");
  });
});
