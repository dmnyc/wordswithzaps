import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { finalizeEvent, getPublicKey } from "nostr-tools";
import { hexToBytes } from "@noble/hashes/utils";
import type { PracticeSessionData } from "../../src/practice/practiceStore";

const ME = "a".repeat(64);

interface Ev {
  id: string;
  kind: number;
  pubkey: string;
  created_at: number;
  content: string;
  tags: string[][];
}
interface Filter {
  authors: string[];
  "#d": string[];
}

/** One relay, keeping the newest copy of each event, as relays do. */
const relay = { events: new Map<string, Ev>(), subs: new Set<{ f: Filter; cb: (e: Ev) => void }>() };
const signer = { approvals: 0, decrypts: 0, refuses: false };
let online = true;
let answering = ["one", "two"];
let memory = new Map<string, string>();

const matches = (f: Filter, e: Ev) =>
  f.authors.includes(e.pubkey) && f["#d"].includes(e.tags.find((t) => t[0] === "d")?.[1] ?? "");
const stored = (f: Filter) => [...relay.events.values()].filter((e) => matches(f, e));

vi.mock("../../src/nostr/client", () => ({
  getCurrentUser: () => ({ pubkey: ME }),
  getCoreRelayUrls: () => [],
  mergeRelayUrls: (...lists: string[][]) => lists.flat(),
  fetchOwnEvents: async (
    pubkey: string,
    f: Filter,
    options: { onAnswered?: (urls: Set<string>) => void },
  ) => {
    options.onAnswered?.(new Set(online ? answering : []));
    return online ? stored({ ...f, authors: [pubkey] }) : [];
  },
  createEvent: (kind: number, content: string, tags: string[][]) => ({ kind, content, tags }),
  subscribeToEvents: (f: Filter, cb: (e: Ev) => void, eose?: () => void) => {
    const sub = { f, cb };
    relay.subs.add(sub);
    queueMicrotask(() => {
      stored(f).forEach(cb);
      eose?.();
    });
    return { unsubscribe: () => void relay.subs.delete(sub) };
  },
  publishEvent: async (event: Ev, options: { signer?: { privateKey: string } } = {}) => {
    if (options.signer) {
      const signed = finalizeEvent({ ...event }, hexToBytes(options.signer.privateKey));
      Object.assign(event, { id: signed.id, pubkey: signed.pubkey });
    } else {
      signer.approvals++;
      Object.assign(event, { id: `key-${signer.approvals}`, pubkey: ME });
    }
    if (!online) throw new Error("offline");
    const key = `${event.pubkey}:${event.tags[0][1]}`;
    const old = relay.events.get(key);
    if (old && old.created_at >= event.created_at) return new Set();
    relay.events.set(key, event);
    relay.subs.forEach((s) => matches(s.f, event) && s.cb(event));
    return new Set();
  },
}));
vi.mock("../../src/nostr/encryption", () => ({
  hasNip44Support: () => true,
  encryptMessage: async (_pk: string, text: string) => {
    if (signer.refuses) throw new Error("denied");
    return `sealed:${text}`;
  },
  decryptMessage: async (_pk: string, text: string) => {
    signer.decrypts++;
    return text.replace("sealed:", "");
  },
}));
vi.mock("../../src/nostr/signerCheck", () => ({ signerConfirmed: async () => true }));

/** A browser: its own storage, and its own copy of the app's modules. */
async function openBrowser(storage = new Map<string, string>()) {
  memory = storage;
  vi.resetModules();
  const store = await import("../../src/practice/practiceStore");
  const sync = await import("../../src/practice/practiceSync");
  const use = <T>(fn: () => T): T => {
    memory = storage;
    return fn();
  };
  return {
    storage,
    store,
    load: () => use(() => store.loadPracticeSession(ME)),
    save: (s: PracticeSessionData) => use(() => store.savePracticeSession(ME, s)),
    create: () => use(() => store.createPracticeSession(ME, "easy")),
    start: async () => {
      memory = storage;
      await sync.startPracticeSync(ME);
      await wait(50);
    },
    stop: () => use(() => sync.stopPracticeSync()),
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Long enough for a turn's save to reach the relay. */
const settle = () => wait(650);

/** The same game some turns later; it's my turn when the count is even. */
function played(s: PracticeSessionData, index: number, status = "active"): PracticeSessionData {
  const { playerOne, playerTwo } = s.state.meta;
  return {
    ...s,
    updatedAt: Date.now(),
    state: {
      ...s.state,
      meta: { ...s.state.meta, status: status as "active" },
      turn: { ...s.state.turn, index, activePlayer: index % 2 === 0 ? playerOne : playerTwo },
    },
  };
}

beforeEach(() => {
  relay.events.clear();
  relay.subs.clear();
  Object.assign(signer, { approvals: 0, decrypts: 0, refuses: false });
  online = true;
  answering = ["one", "two"];
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => void memory.set(k, v),
    removeItem: (k: string) => void memory.delete(k),
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
const open: { stop: () => void }[] = [];
afterEach(() => {
  open.splice(0).forEach((b) => b.stop());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function browser(storage?: Map<string, string>) {
  const b = await openBrowser(storage);
  open.push(b);
  return b;
}

describe("computer game sync", () => {
  it("carries a game to another browser, asking the signer once however many turns", async () => {
    const a = await browser();
    await a.start();
    let game = a.create();
    await settle();
    expect(relay.events.size).toBe(0);

    for (const turn of [2, 4, 6]) a.save((game = played(game, turn)));
    await settle();
    a.save((game = played(game, 8)));
    await settle();
    expect(signer.approvals).toBe(1);

    const b = await browser();
    await b.start();
    expect(b.load()?.state.turn.index).toBe(8);
    expect(b.load()?.humanRack).toEqual(game.humanRack);
    expect(b.load()?.computerRack).toEqual(game.computerRack);
    expect(b.load()?.inGame).toBe(false);
    expect(signer).toMatchObject({ approvals: 1, decrypts: 1 });
    b.stop();

    // Opening it again doesn't ask to read the key again.
    const again = await browser(b.storage);
    await again.start();
    expect(signer).toMatchObject({ approvals: 1, decrypts: 1 });
  });

  it("nothing on the relay shows whose game it is, or what's in it", async () => {
    const a = await browser();
    await a.start();
    a.save(played(a.create(), 2));
    await settle();
    const [key, game] = [...relay.events.values()];
    expect(key.pubkey).toBe(ME);
    expect(game.pubkey).toBe(getPublicKey(hexToBytes(key.content.replace("sealed:", ""))));
    expect(JSON.stringify(game)).not.toContain(ME);
    expect(game.content).not.toContain("gz:");
  });

  it("waits for the computer's turn, so half a round isn't sent", async () => {
    const a = await browser();
    await a.start();
    const game = a.create();
    a.save(played(game, 3));
    await settle();
    expect(relay.events.size).toBe(0);
    a.save(played(game, 4));
    await settle();
    expect(relay.events.size).toBe(2);
  });

  it("a finished game ends everywhere and never comes back", async () => {
    const a = await browser();
    await a.start();
    const game = played(a.create(), 2);
    a.save(game);
    await settle();
    const b = await browser();
    await b.start();
    b.save(played(b.load() as PracticeSessionData, 6, "completed"));
    await settle();
    a.stop();
    await a.start();
    expect(a.load()?.state.meta.status).toBe("completed");

    // A new one started while the relays still have the old one underway.
    a.stop();
    const next = a.create();
    const [gameKey] = [...relay.events.keys()].filter((k) => k.includes("computer-game"));
    expect(gameKey).toBeTruthy();
    expect(a.store.isNewerSession(game, next)).toBe(false);
  });

  it("an old copy never replaces one further along", async () => {
    const a = await browser();
    await a.start();
    const game = a.create();
    a.save(played(game, 2));
    await settle();
    a.stop();
    // Played on without a connection.
    a.save(played(game, 10));
    await a.start();
    expect(a.load()?.state.turn.index).toBe(10);
    await settle();
    const b = await browser();
    await b.start();
    expect(b.load()?.state.turn.index).toBe(10);
  });

  it("a game underway elsewhere replaces one that was only just opened", async () => {
    const a = await browser();
    await a.start();
    a.save(played(a.create(), 4));
    await settle();
    const b = await browser();
    b.create();
    await b.start();
    expect(b.load()?.state.turn.index).toBe(4);
  });

  it("keeps the game here when the signer says no, and doesn't ask on every turn", async () => {
    signer.refuses = true;
    const a = await browser();
    const encrypt = vi.spyOn(await import("../../src/nostr/encryption"), "encryptMessage");
    await a.start();
    const game = a.create();
    for (const turn of [2, 4, 6]) {
      a.save(played(game, turn));
      await settle();
    }
    expect(encrypt).toHaveBeenCalledTimes(1);
    expect(relay.events.size).toBe(0);
    expect(a.load()?.state.turn.index).toBe(6);
  });

  it("a win that came with the synced game counts here too", async () => {
    const a = await browser();
    await a.start();
    const game = a.create();
    a.save(played(game, 2));
    await settle();
    const won = played(game, 6, "completed");
    won.state.meta.winner = ME;
    a.save(won);
    await settle();
    a.stop();

    const b = await browser();
    const prizes = await import("../../src/prizes/prizeStore");
    memory = b.storage;
    await prizes.startPrizeLedger(ME);
    await b.start();
    expect(prizes.getPrizeLedger().earned).toHaveProperty("shuffler");
    prizes.stopPrizeLedger();
  });

  it("never makes a second key while the relays can't be asked for the first", async () => {
    online = false;
    const a = await browser();
    await a.start();
    a.save(played(a.create(), 2));
    await settle();
    expect(signer.approvals).toBe(0);
  });

  it("doesn't take one empty relay's word that there's no key", async () => {
    answering = ["one"];
    const a = await browser();
    await a.start();
    a.save(played(a.create(), 2));
    await settle();
    expect(signer.approvals).toBe(0);
  });
});
