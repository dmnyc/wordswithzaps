import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameSummary } from "../../src/nostr/games";
import type { GameState } from "../../src/types/game";

const ME = "a".repeat(64);
const THEM = "b".repeat(64);

const relays = { answering: ["one", "two"], events: new Map<string, unknown>(), asked: [] as string[][] };
/** Events the signer says no to. */
const signer = { asked: 0, refuses: new Set<string>() };
const list = { games: [] as GameSummary[], isLoading: false, listeners: new Set<() => void>() };

vi.mock("../../src/nostr/client", () => ({
  getCurrentUser: () => ({ pubkey: ME }),
  getCoreRelayUrls: () => [],
  getDiscoveryRelayUrls: async () => [],
  mergeRelayUrls: (...lists: string[][]) => lists.flat(),
  subscribeToEvents: () => ({ unsubscribe: () => {} }),
  createEvent: () => ({}),
  publishEvent: async () => new Set(),
  fetchOwnEvents: async () => [],
  fetchEvents: async (f: { ids: string[] }, o: { onAnswered?: (urls: Set<string>) => void }) => {
    relays.asked.push(f.ids);
    o.onAnswered?.(new Set(relays.answering));
    return relays.answering.length ? f.ids.filter((id) => relays.events.has(id)).map((id) => relays.events.get(id)) : [];
  },
}));
vi.mock("../../src/nostr/encryption", () => ({
  hasNip44Support: () => true,
  encryptMessage: async (_pk: string, text: string) => text,
  decryptMessage: async (_pk: string, text: string) => text,
  decryptGameState: async (_pk: string, text: string) => {
    signer.asked++;
    if (signer.refuses.has(text)) throw new Error("denied");
    return finished(text);
  },
}));
vi.mock("../../src/nostr/signerCheck", () => ({ signerConfirmed: async () => true }));
vi.mock("../../src/stores/userGamesStore", () => ({
  getUserGamesSnapshot: () => ({ games: list.games, isLoading: list.isLoading }),
  subscribeUserGames: (fn: () => void) => {
    list.listeners.add(fn);
    return () => list.listeners.delete(fn);
  },
}));

function finished(gameId: string): GameState {
  return {
    meta: { gameId, playerOne: ME, playerTwo: THEM, status: "completed", winner: ME },
    turn: { index: 5, activePlayer: ME, timestamp: 0, lastMoveHash: "" },
    board: {},
    scoring: { p1Score: 9, p2Score: 0, history: Array.from({ length: 5 }, (_, i) => ({ player: ME, word: "WORD", score: 9, coords: [`7,${i}`] })) },
    tileBag: [],
  } as unknown as GameState;
}

/** The lobby knows these games, and the relays hold them. */
function played(...ids: string[]): void {
  list.games = ids.map((id) => ({
    gameId: id, opponentPubkey: THEM, players: [ME, THEM], updatedAt: 1, eventId: `event-${id}`, status: "completed",
  }));
  for (const id of ids) relays.events.set(`event-${id}`, { id: `event-${id}`, pubkey: THEM, content: id, created_at: 1_700_000_000 });
}

let storage: Map<string, string>;
async function openApp() {
  vi.resetModules();
  const old = await import("../../src/prizes/oldGames");
  const store = await import("../../src/prizes/prizeStore");
  open.push(old.stopCounting, store.stopPrizeLedger);
  return { ...old, counted: () => Object.keys(store.getPrizeLedger().games).sort() };
}
const open: (() => void)[] = [];

beforeEach(() => {
  Object.assign(relays, { answering: ["one", "two"], events: new Map(), asked: [] });
  Object.assign(signer, { asked: 0, refuses: new Set() });
  Object.assign(list, { games: [], isLoading: false });
  storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  open.splice(0).forEach((stop) => stop());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("counting old games", () => {
  it("counts them by itself when the key is here, once", async () => {
    played("a", "b", "c");
    const app = await openApp();
    await app.startCounting(ME, true);
    await vi.waitFor(() => expect(app.counted()).toEqual(["a", "b", "c"]));
    expect(app.getOldGames().waiting).toBe(0);

    const again = await openApp();
    await again.startCounting(ME, true);
    list.listeners.forEach((fn) => fn());
    expect(relays.asked).toHaveLength(1);
    expect(signer.asked).toBe(3);
  });

  it("counts games that load after it starts", async () => {
    list.isLoading = true;
    const app = await openApp();
    await app.startCounting(ME, true);
    played("a");
    list.isLoading = false;
    list.listeners.forEach((fn) => fn());
    await vi.waitFor(() => expect(app.counted()).toEqual(["a"]));
  });

  it("asks a signer for nothing until the player taps", async () => {
    played("a", "b");
    const app = await openApp();
    await app.startCounting(ME, false);
    expect(app.getOldGames()).toMatchObject({ waiting: 2, progress: null });
    expect(signer.asked).toBe(0);

    const seen: string[] = [];
    app.subscribeOldGames(() => {
      const { progress } = app.getOldGames();
      if (progress) seen.push(`${progress.done}/${progress.total}`);
    });
    app.countOldGames();
    app.countOldGames();
    await vi.waitFor(() => expect(app.getOldGames()).toEqual({ waiting: 0, progress: null, stopped: false }));
    expect(app.counted()).toEqual(["a", "b"]);
    expect(signer.asked).toBe(2);
    expect(seen).toEqual(["0/2", "1/2", "2/2"]);
  });

  it("stops asking after two refusals, and can be tried again", async () => {
    played("a", "b", "c", "d");
    signer.refuses = new Set(["b", "c"]);
    const app = await openApp();
    await app.startCounting(ME, false);
    app.countOldGames();
    await vi.waitFor(() => expect(app.getOldGames()).toEqual({ waiting: 3, progress: null, stopped: true }));
    expect(signer.asked).toBe(3);

    signer.refuses.clear();
    app.countOldGames();
    await vi.waitFor(() => expect(app.getOldGames().waiting).toBe(0));
    expect(app.counted()).toEqual(["a", "b", "c", "d"]);
  });

  it("a game that can't be read isn't offered again", async () => {
    played("a", "broken", "c");
    signer.refuses = new Set(["broken"]);
    const app = await openApp();
    await app.startCounting(ME, false);
    app.countOldGames();
    await vi.waitFor(() => expect(app.getOldGames()).toEqual({ waiting: 0, progress: null, stopped: false }));
    const again = await openApp();
    await again.startCounting(ME, false);
    expect(again.getOldGames().waiting).toBe(0);
  });

  it("keeps the button when no relay answers", async () => {
    played("a");
    relays.answering = [];
    const app = await openApp();
    await app.startCounting(ME, false);
    app.countOldGames();
    await vi.waitFor(() => expect(app.getOldGames()).toEqual({ waiting: 1, progress: null, stopped: true }));
  });

  it("stops when the player signs out", async () => {
    played("a", "b");
    const app = await openApp();
    await app.startCounting(ME, false);
    app.countOldGames();
    app.stopCounting();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(signer.asked).toBe(0);
    expect(app.getOldGames().waiting).toBe(0);
  });
});
