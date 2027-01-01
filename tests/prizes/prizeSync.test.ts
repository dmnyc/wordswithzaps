import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameState } from "../../src/types/game";

const ME = "a".repeat(64);
const KEY = `wwz_prize_ledger_dev_${ME}`;

interface Ev {
  id: string;
  created_at: number;
  content: string;
}

/** One relay keeping the newest copy, shared by every device. */
const relay = { event: null as Ev | null, subs: new Set<(e: Ev) => void>(), live: true, sent: 0 };
const signer = { refuses: false, silent: false, asked: 0 };
let online = true;
/** The relays that answer when asked what they hold. */
let answering = ["one", "two"];
/** Whose storage the running code sees: every device has its own. */
const device = new AsyncLocalStorage<Map<string, string>>();
const memory = () => device.getStore() as Map<string, string>;
const onThisDevice = <A extends unknown[]>(fn: (...args: A) => void) => {
  const storage = device.getStore();
  return storage ? (...args: A) => device.run(storage, () => fn(...args)) : fn;
};
const realTimeout = setTimeout;

vi.mock("../../src/nostr/client", () => ({
  getCurrentUser: () => ({ pubkey: ME }),
  getCoreRelayUrls: () => [],
  mergeRelayUrls: (...lists: string[][]) => lists.flat(),
  fetchOwnEvents: async (_pk: string, _f: unknown, options: { onAnswered?: (urls: Set<string>) => void }) => {
    options.onAnswered?.(new Set(answering));
    return answering.length > 0 && relay.event ? [relay.event] : [];
  },
  createEvent: (kind: number, content: string, tags: string[][]) => ({ kind, content, tags }),
  subscribeToEvents: (_f: unknown, onEvent: (e: Ev) => void) => {
    const cb = onThisDevice(onEvent);
    relay.subs.add(cb);
    return { unsubscribe: () => void relay.subs.delete(cb) };
  },
  signWithTimeout: async () => {},
  publishEvent: async (event: Ev) => {
    if (!online) throw new Error("offline");
    event.id = `sent-${++relay.sent}`;
    if (relay.event && relay.event.created_at >= event.created_at) return new Set();
    relay.event = event;
    if (relay.live) relay.subs.forEach((cb) => cb(event));
    return new Set();
  },
}));
let nonce = 0;
vi.mock("../../src/nostr/encryption", () => ({
  hasNip44Support: () => true,
  encryptMessage: async (_pk: string, text: string) => `${++nonce}|${text}`,
  decryptMessage: async (_pk: string, text: string) => {
    signer.asked++;
    if (signer.refuses) throw new Error(signer.silent ? "Signer didn't respond (decrypt)" : "denied");
    return text.slice(text.indexOf("|") + 1);
  },
}));
vi.mock("../../src/nostr/signerCheck", async (original) => ({
  ...(await original<typeof import("../../src/nostr/signerCheck")>()),
  signerConfirmed: async () => true,
}));

/** A tab: its own copy of the app, on a device's storage. */
async function openTab(storage = new Map<string, string>()) {
  vi.resetModules();
  const store = await import("../../src/prizes/prizeStore");
  const { getDifficultyStatuses } = await import("../../src/practice/practiceStore");
  const tab = {
    storage,
    store,
    start: () => device.run(storage, () => store.startPrizeLedger(ME)),
    sync: () => device.run(storage, () => store.syncPrizeLedger()),
    play: (id: string, difficulty: "easy" | "medium", status = "completed") =>
      device.run(storage, () =>
        store.recordGameState(game(id, status), { source: "practice", difficulty, createdAt: 1_900_000_000 }),
      ),
    paigeUnlocked: () =>
      getDifficultyStatuses(store.getPrizeLedger()).find((s) => s.difficulty === "medium")?.unlocked,
  };
  open.push(tab);
  return tab;
}
const open: { store: { stopPrizeLedger: () => void } }[] = [];

/** Five of my moves, the fewest that count. */
function game(gameId: string, status: string): GameState {
  return {
    meta: { gameId, playerOne: ME, playerTwo: "practice:easy", status, winner: status === "completed" ? ME : undefined },
    turn: { index: 5, activePlayer: ME, timestamp: 0, lastMoveHash: "" },
    board: {},
    scoring: { p1Score: 9, p2Score: 0, history: Array.from({ length: 5 }, (_, i) => ({ player: ME, word: "WORD", score: 9, coords: [`7,${i}`] })) },
    tileBag: [],
  } as unknown as GameState;
}

/** Long enough for a save to reach the relay and the other devices. */
async function settle() {
  for (let i = 0; i < 4; i++) {
    await vi.advanceTimersByTimeAsync(3100);
    // Compression is real async work, so let it finish.
    for (let n = 0; n < 5; n++) await new Promise((r) => realTimeout(r, 2));
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const fakeTimeout = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (fn: () => void, ms?: number) => fakeTimeout(onThisDevice(fn), ms));
  Object.assign(relay, { event: null, live: true, sent: 0 });
  relay.subs.clear();
  Object.assign(signer, { refuses: false, silent: false, asked: 0 });
  online = true;
  answering = ["one", "two"];
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => memory().get(k) ?? null,
    setItem: (k: string, v: string) => void memory().set(k, v),
    removeItem: (k: string) => void memory().delete(k),
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  open.splice(0).forEach((t) => t.store.stopPrizeLedger());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("prize sync", () => {
  it("an older tab never erases a win from the browser or the relays", async () => {
    relay.live = false;
    const old = await openTab();
    await old.start();
    const tab = await openTab(old.storage);
    await tab.start();
    tab.play("rita", "easy");
    await settle();

    old.play("other", "easy", "active");
    expect(JSON.parse(old.storage.get(KEY) ?? "{}").earned).toHaveProperty("shuffler");
    old.play("other", "easy", "abandoned");
    await settle();

    const reopened = await openTab(old.storage);
    await reopened.start();
    expect(reopened.paigeUnlocked()).toBe(true);
    const phone = await openTab();
    await phone.start();
    expect(phone.paigeUnlocked()).toBe(true);
  });

  it("puts back a win that a tab on an older version erased", async () => {
    const listeners = new Map<string, (e: { key: string }) => void>();
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: (e: { key: string }) => void) => listeners.set(type, fn),
      removeEventListener: () => {},
    });
    const tab = await openTab();
    await tab.start();
    const before = tab.storage.get(KEY) as string;
    tab.play("rita", "easy");
    tab.storage.set(KEY, before);
    device.run(tab.storage, () => listeners.get("storage")?.({ key: KEY }));
    expect(tab.paigeUnlocked()).toBe(true);
    expect(JSON.parse(tab.storage.get(KEY) ?? "{}").earned).toHaveProperty("shuffler");
  });

  it("reads the relays again on a browser an older version left without its wins", async () => {
    const desktop = await openTab();
    await desktop.start();
    desktop.play("rita", "easy");
    await settle();
    const erased = await openTab(
      new Map([
        [KEY, JSON.stringify({ v: 1, games: {}, earned: {}, sent: [], unseen: [] })],
        [`${KEY}_sync`, JSON.stringify({ mergedId: relay.event?.id })],
      ]),
    );
    await erased.start();
    expect(erased.paigeUnlocked()).toBe(true);
  });

  it("a win unlocks the next player on a device that's already open", async () => {
    const phone = await openTab();
    await phone.start();
    expect(phone.paigeUnlocked()).toBe(false);
    const desktop = await openTab();
    await desktop.start();
    desktop.play("rita", "easy");
    await settle();
    expect(phone.paigeUnlocked()).toBe(true);
    // Both agree, so they don't keep answering each other.
    const sent = relay.sent;
    await settle();
    expect(relay.sent).toBe(sent);
    expect(sent).toBeLessThanOrEqual(2);
  });

  it("two devices playing apart both keep their wins", async () => {
    relay.live = false;
    const a = await openTab();
    await a.start();
    const b = await openTab();
    await b.start();
    a.play("rita", "easy");
    await settle();
    b.play("paige", "medium");
    await settle();
    relay.live = true;
    relay.subs.forEach((cb) => cb(relay.event as Ev));
    await settle();
    const fresh = await openTab();
    await fresh.start();
    expect(Object.keys(fresh.store.getPrizeLedger().earned)).toEqual(
      expect.arrayContaining(["shuffler", "word-nerd"]),
    );
  });

  it("never publishes over a copy the signer didn't open, and syncs when asked", async () => {
    const desktop = await openTab();
    await desktop.start();
    desktop.play("rita", "easy");
    await settle();
    desktop.store.stopPrizeLedger();
    const kept = relay.event?.id;

    signer.refuses = true;
    signer.asked = 0;
    const phone = await openTab();
    await phone.start();
    expect(phone.store.isPrizeSyncBlocked()).toBe(true);
    phone.play("mine", "medium");
    await settle();
    expect(relay.event?.id).toBe(kept);
    expect(signer.asked).toBe(1);

    signer.refuses = false;
    await phone.sync();
    expect(phone.store.isPrizeSyncBlocked()).toBe(false);
    expect(phone.paigeUnlocked()).toBe(true);
    await settle();
    const fresh = await openTab();
    await fresh.start();
    expect(Object.keys(fresh.store.getPrizeLedger().games).sort()).toEqual(["mine", "rita"]);
  });

  it("asks about a copy the signer said no to once, not on every visit", async () => {
    const desktop = await openTab();
    await desktop.start();
    desktop.play("rita", "easy");
    await settle();

    Object.assign(signer, { refuses: true, asked: 0 });
    const phone = new Map<string, string>([[KEY, desktop.storage.get(KEY)!]]);
    for (let visit = 0; visit < 3; visit++) {
      const tab = await openTab(phone);
      await tab.start();
      expect(tab.store.isPrizeSyncBlocked()).toBe(true);
    }
    expect(signer.asked).toBe(1);
    signer.refuses = false;
    const tab = await openTab(phone);
    await tab.start();
    await tab.sync();
    expect(tab.store.isPrizeSyncBlocked()).toBe(false);
  });

  it("asks again on the next visit when the signer never answered", async () => {
    const desktop = await openTab();
    await desktop.start();
    desktop.play("rita", "easy");
    await settle();

    Object.assign(signer, { refuses: true, silent: true, asked: 0 });
    const phone = new Map<string, string>([[KEY, desktop.storage.get(KEY)!]]);
    for (let visit = 0; visit < 2; visit++) await (await openTab(phone)).start();
    expect(signer.asked).toBe(2);
  });

  it("doesn't publish while the relays can't say what they hold", async () => {
    online = false;
    answering = [];
    const phone = await openTab();
    await phone.start();
    phone.play("rita", "easy");
    await settle();
    expect(relay.sent).toBe(0);
    online = true;
    answering = ["one", "two"];
    phone.store.stopPrizeLedger();
    await phone.start();
    await settle();
    expect(relay.sent).toBeGreaterThan(0);
  });

  it("doesn't take one empty relay's word that nothing is saved", async () => {
    answering = ["one"];
    const phone = await openTab();
    await phone.start();
    phone.play("mine", "easy");
    await settle();
    expect(relay.sent).toBe(0);
  });

  const has = (tab: Awaited<ReturnType<typeof openTab>>, gameId: string) =>
    gameId in tab.store.getPrizeLedger().games;

  /** A desktop's saved wins, on a relay that a new phone doesn't hear from at first. */
  async function buriedWins() {
    const desktop = await openTab();
    await desktop.start();
    desktop.play("rita", "easy");
    await settle();
    desktop.store.stopPrizeLedger();
    const saved = relay.event as Ev;
    saved.created_at -= 100;
    relay.event = null;
    const phone = await openTab();
    await phone.start();
    phone.play("mine", "medium");
    await settle();
    signer.asked = 0;
    return { saved, phone };
  }
  const arrive = async (e: Ev) => {
    relay.subs.forEach((cb) => cb(e));
    await settle();
  };

  it("a new device takes in older wins that turn up after it has saved its own", async () => {
    const { saved, phone } = await buriedWins();
    expect(has(phone, "rita")).toBe(false);
    await arrive(saved);
    expect(has(phone, "rita")).toBe(true);
    // The relays get both, and the signer isn't asked about that copy again.
    const fresh = await openTab();
    await fresh.start();
    expect(Object.keys(fresh.store.getPrizeLedger().games).sort()).toEqual(["mine", "rita"]);
    signer.asked = 0;
    await arrive(saved);
    expect(signer.asked).toBe(0);
  });

  it("finds them after a restart too, and only asks once", async () => {
    const { saved, phone } = await buriedWins();
    phone.store.stopPrizeLedger();
    const again = await openTab(phone.storage);
    await again.start();
    await arrive(saved);
    expect(has(again, "rita")).toBe(true);
    expect(signer.asked).toBe(1);
    again.store.stopPrizeLedger();
    const later = await openTab(phone.storage);
    await later.start();
    await arrive(saved);
    expect(signer.asked).toBe(1);
  });

  it("ignores copies older than one it has read, and its own", async () => {
    const desktop = await openTab();
    await desktop.start();
    desktop.play("rita", "easy");
    await settle();
    const first = { ...(relay.event as Ev), created_at: (relay.event as Ev).created_at - 50 };
    desktop.play("paige", "medium");
    await settle();
    signer.asked = 0;
    await arrive(first);
    expect(signer.asked).toBe(0);
    desktop.store.stopPrizeLedger();
    const phone = await openTab();
    await phone.start();
    expect(signer.asked).toBe(1);
    await arrive(first);
    expect(signer.asked).toBe(1);
  });

  it("sends many counted games together", async () => {
    const tab = await openTab();
    await tab.start();
    tab.store.holdPrizePublish(true);
    for (const id of ["a", "b", "c"]) {
      tab.play(id, "medium");
      await settle();
    }
    expect(relay.sent).toBe(0);
    device.run(tab.storage, () => tab.store.holdPrizePublish(false));
    await settle();
    expect(relay.sent).toBe(1);
  });
});
