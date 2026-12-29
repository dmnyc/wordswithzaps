import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface PublishedEvent {
  kind: number;
  content: string;
  tags: string[][];
  created_at?: number;
  ndk?: unknown;
  sign: () => Promise<void>;
  publish: () => Promise<void>;
}

const publishedEvents: PublishedEvent[] = [];
let relayEvents: Array<{ content: string; created_at: number }> = [];
let answering = 3;
let me = "a".repeat(64);

// Set before the module loads, so its "storage" listener lands here.
const onStorage = vi.hoisted(() => {
  const listeners: ((event: { key: string }) => void)[] = [];
  Object.assign(globalThis, {
    window: {
      addEventListener: (type: string, listener: (event: { key: string }) => void) => {
        if (type === "storage") listeners.push(listener);
      },
    },
  });
  return (event: { key: string }) => listeners.forEach((listener) => listener(event));
});

vi.mock("../../src/nostr/client", () => ({
  getNDK: () => ({}),
  getDiscoveryRelayUrls: async () => [],
  fetchEvents: async (_: unknown, options: { onAnswered: (urls: Set<string>) => void }) => {
    options.onAnswered(new Set(Array.from({ length: answering }, (_, i) => `wss://${i}`)));
    return [...relayEvents];
  },
  getCurrentUser: () => ({ pubkey: me }),
  createEvent: (kind: number, content: string, tags: string[][]) => {
    const ev: PublishedEvent = {
      kind,
      content,
      tags,
      created_at: Math.floor(Date.now() / 1000),
      sign: vi.fn(async () => {}),
      publish: vi.fn(async () => {
        publishedEvents.push(ev);
      }),
    };
    return ev;
  },
}));

import {
  clearSettingsCache,
  flushPendingSettingsSync,
  syncSettingsOnLogin,
  updateSetting,
} from "../../src/settings/nostrSettings";
import {
  subscribeAppSettings,
  getZapNudgeDefaultAmount,
  setZapNudgeDefaultAmount,
  getTurnScreenEnabled,
  setTurnScreenEnabled,
  getPublishToLeaderboard,
  setPublishToLeaderboard,
} from "../../src/settings/appSettings";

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

describe("nostrSettings & zapNudgeDefaultAmount sync", () => {
  beforeEach(() => {
    publishedEvents.length = 0;
    relayEvents = [];
    answering = 3;
    me = "a".repeat(64);
    clearSettingsCache();
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
    });
    Object.defineProperty(globalThis, "window", {
      value: globalThis,
      configurable: true,
    });
  });

  afterEach(() => {
    clearSettingsCache();
  });

  it("coalesces rapid updates (e.g. 8 then 84) into a single relay publish with 84", async () => {
    void updateSetting("zapNudgeDefaultAmount", 8);
    void updateSetting("zapNudgeDefaultAmount", 84);

    await flushPendingSettingsSync();

    expect(publishedEvents).toHaveLength(1);
    const saved = JSON.parse(publishedEvents[0].content);
    expect(saved.zapNudgeDefaultAmount).toBe(84);
  });

  it("assigns strictly monotonic created_at across consecutive saves in the same second", async () => {
    void updateSetting("zapNudgeDefaultAmount", 21);
    await flushPendingSettingsSync();

    void updateSetting("zapNudgeDefaultAmount", 84);
    await flushPendingSettingsSync();

    expect(publishedEvents).toHaveLength(2);
    expect(publishedEvents[1].created_at!).toBeGreaterThan(
      publishedEvents[0].created_at!,
    );
    expect(JSON.parse(publishedEvents[1].content).zapNudgeDefaultAmount).toBe(84);
  });

  it("skips redundant relay writes when setZapNudgeDefaultAmount is called with the unchanged value", async () => {
    setZapNudgeDefaultAmount(84);
    await flushPendingSettingsSync();
    expect(publishedEvents).toHaveLength(1);
    expect(getZapNudgeDefaultAmount()).toBe(84);

    setZapNudgeDefaultAmount(84);
    await flushPendingSettingsSync();
    expect(publishedEvents).toHaveLength(1);

    setZapNudgeDefaultAmount(-5);
    setZapNudgeDefaultAmount(Number.NaN);
    expect(getZapNudgeDefaultAmount()).toBe(84);
  });

  it("keeps the after-move screen on until it's switched off, and syncs the choice", async () => {
    expect(getTurnScreenEnabled()).toBe(true);
    setTurnScreenEnabled(false);
    await flushPendingSettingsSync();
    expect(getTurnScreenEnabled()).toBe(false);
    expect(JSON.parse(publishedEvents[0].content).turnScreen).toBe(false);
  });

  it("preserves pending local updates during syncSettingsOnLogin", async () => {
    relayEvents = [
      {
        created_at: Math.floor(Date.now() / 1000) - 60,
        content: JSON.stringify({ zapNudgeDefaultAmount: 8 }),
      },
    ];

    setZapNudgeDefaultAmount(84);
    await syncSettingsOnLogin();

    expect(getZapNudgeDefaultAmount()).toBe(84);
  });

  const saved = (settings: object) => [{ created_at: 1000, content: JSON.stringify(settings) }];

  it("writes nothing when too few relays answered to know what's saved", async () => {
    answering = 1;
    await syncSettingsOnLogin();
    setZapNudgeDefaultAmount(84);
    await flushPendingSettingsSync();
    expect(publishedEvents).toHaveLength(0);

    // The change waits, and goes on top of what was there.
    answering = 3;
    relayEvents = saved({ nostrClient: "primal", zapNudgeDefaultAmount: 8 });
    await flushPendingSettingsSync();
    expect(JSON.parse(publishedEvents[0].content)).toMatchObject({
      nostrClient: "primal",
      zapNudgeDefaultAmount: 84,
    });
  });

  it("doesn't hand one account's settings to the next, and brings them back", async () => {
    relayEvents = saved({ zapNudgeDefaultAmount: 84, dismissedGames: ["g1"] });
    await syncSettingsOnLogin();
    expect(getZapNudgeDefaultAmount()).toBe(84);

    clearSettingsCache();
    me = "b".repeat(64);
    relayEvents = [];
    await syncSettingsOnLogin();
    expect(getZapNudgeDefaultAmount()).toBe(0);
    expect(publishedEvents).toHaveLength(1);
    expect(JSON.parse(publishedEvents[0].content)).toMatchObject({
      zapNudgeDefaultAmount: 0,
      dismissedGames: [],
    });

    clearSettingsCache();
    me = "a".repeat(64);
    answering = 0;
    await syncSettingsOnLogin();
    expect(getZapNudgeDefaultAmount()).toBe(84);
    expect(publishedEvents).toHaveLength(1);
  });

  it("drops a read that comes back after the account changed", async () => {
    relayEvents = saved({ zapNudgeDefaultAmount: 84 });
    const sync = syncSettingsOnLogin();
    me = "b".repeat(64);
    await sync;
    expect(getZapNudgeDefaultAmount()).toBe(0);
  });

  it("keeps the leaderboard on until it's switched off", async () => {
    await syncSettingsOnLogin();
    expect(JSON.parse(publishedEvents[0].content).publishToLeaderboard).toBe(true);
    relayEvents = saved({ nostrClient: "primal" });
    await syncSettingsOnLogin();
    expect(getPublishToLeaderboard()).toBe(true);

    setPublishToLeaderboard(false);
    await flushPendingSettingsSync();
    expect(JSON.parse(publishedEvents[1].content).publishToLeaderboard).toBe(false);
    relayEvents = saved({ publishToLeaderboard: false });
    await syncSettingsOnLogin();
    expect(getPublishToLeaderboard()).toBe(false);
  });

  it("keeps a setting changed in another tab when this one saves", async () => {
    void updateSetting("zapNudgeDefaultAmount", 21);
    await flushPendingSettingsSync();

    // The other tab turns the turn screen off.
    localStorage.setItem("wwz_settings_owner", me);
    localStorage.setItem("wordswithzaps_turn_screen", "false");
    const seen = vi.fn();
    const stop = subscribeAppSettings(seen);
    onStorage({ key: "wordswithzaps_turn_screen" });
    expect(seen).toHaveBeenCalled();
    stop();

    void updateSetting("zapNudgeDefaultAmount", 84);
    await flushPendingSettingsSync();
    const saved = JSON.parse(publishedEvents[1].content);
    expect(saved.turnScreen).toBe(false);
    expect(saved.zapNudgeDefaultAmount).toBe(84);
  });

  it("leaves another account's settings alone", async () => {
    void updateSetting("zapNudgeDefaultAmount", 21);
    await flushPendingSettingsSync();
    localStorage.setItem("wwz_settings_owner", "b".repeat(64));
    localStorage.setItem("wordswithzaps_turn_screen", "false");
    onStorage({ key: "wordswithzaps_turn_screen" });
    void updateSetting("zapNudgeDefaultAmount", 84);
    await flushPendingSettingsSync();
    expect(JSON.parse(publishedEvents[1].content).turnScreen).toBe(true);
  });
});
