import { beforeEach, describe, expect, it, vi } from "vitest";

const map = vi.hoisted(() => {
  const m = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    },
  });
  return m;
});

import {
  addNotification,
  getNotifications,
  openNotifications,
  type Notification,
} from "../../src/stores/notificationStore";

const A = "a".repeat(64);
const B = "b".repeat(64);
const zap = (id: string, extra: object = {}) =>
  ({ id, type: "zap", fromPubkey: B, createdAt: 1, read: false, ...extra }) as Notification;
const ids = () => getNotifications().map((n) => n.id);

beforeEach(() => {
  openNotifications(null);
  map.clear();
});

describe("notifications per account", () => {
  it("keeps each account's own", () => {
    openNotifications(A);
    addNotification(zap("1"));
    openNotifications(null);
    expect(ids()).toEqual([]);
    openNotifications(B);
    expect(ids()).toEqual([]);
    addNotification(zap("2"));
    openNotifications(A);
    expect(ids()).toEqual(["1"]);
  });

  it("gives the old shared list to the first account only", () => {
    map.set("wwz_notifications_v1", JSON.stringify([zap("old", { read: true })]));
    openNotifications(A);
    expect(ids()).toEqual(["old"]);
    openNotifications(B);
    expect(ids()).toEqual([]);
    openNotifications(A);
    expect(getNotifications()[0].read).toBe(true);
  });

  it("drops entries that would crash the page", () => {
    const bad = [
      null,
      "text",
      zap("content", { content: { a: 1 } }),
      zap("sender", { fromPubkey: "nobody" }),
      zap("sender2", { fromPubkey: { toString: 1 } }),
      zap("tags", { tags: [["e", 5]] }),
      zap("time", { createdAt: "now" }),
    ];
    map.set("wwz_notifications_v1", JSON.stringify([...bad, zap("good", { content: "gg", tags: [["e", "x"]] })]));
    openNotifications(A);
    expect(ids()).toEqual(["good"]);
    addNotification(zap("late", { content: 5 }));
    expect(ids()).toEqual(["good"]);
  });
});
