import { beforeEach, describe, expect, it, vi } from "vitest";

const { map, fromOtherTab } = vi.hoisted(() => {
  const m = new Map<string, string>();
  let onStorage = (_: { key: string }) => {};
  Object.assign(globalThis, {
    window: {
      addEventListener: (_: string, listener: typeof onStorage) => (onStorage = listener),
    },
    localStorage: {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    },
  });
  return {
    map: m,
    fromOtherTab: (key: string, value: unknown) => {
      m.set(key, JSON.stringify(value));
      onStorage({ key });
    },
  };
});

import {
  addNotification,
  getNotifications,
  getUnreadCount,
  markAllRead,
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

describe("the same account in two tabs", () => {
  const key = `wwz_notifications_v2_${A}`;

  it("clears here what was read there", () => {
    openNotifications(A);
    addNotification(zap("1"));
    expect(getUnreadCount()).toBe(1);
    fromOtherTab(key, [zap("1", { read: true }), zap("2", { read: true })]);
    expect(getUnreadCount()).toBe(0);
    expect(ids().sort()).toEqual(["1", "2"]);
  });

  it("doesn't turn read items back to unread", () => {
    openNotifications(A);
    addNotification(zap("1"));
    // Read there, and this tab hasn't heard yet.
    map.set(key, JSON.stringify([zap("1", { read: true })]));
    addNotification(zap("2"));
    const saved = JSON.parse(map.get(key)!) as Notification[];
    expect(saved.find((n) => n.id === "1")?.read).toBe(true);
    expect(getUnreadCount()).toBe(1);
  });

  it("stays read here when that tab saves an older copy", () => {
    openNotifications(A);
    addNotification(zap("1"));
    markAllRead();
    fromOtherTab(key, [zap("1")]);
    expect(getUnreadCount()).toBe(0);
  });

  it("ignores another account's list", () => {
    openNotifications(A);
    fromOtherTab(`wwz_notifications_v2_${B}`, [zap("9")]);
    expect(ids()).toEqual([]);
  });
});
