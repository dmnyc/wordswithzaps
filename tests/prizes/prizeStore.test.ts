import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameState, MoveHistory } from "../../src/types/game";

const ME = "a".repeat(64);
const OPP = "b".repeat(64);

const relay: { events: { id?: string; created_at: number; content: string }[] } = { events: [] };
const signer = { decrypts: 0, confirmed: true, publishFails: false, failed: 0, signs: 0, refuses: false };
const published: { created_at?: number; content: string; tags: string[][] }[] = [];

vi.mock("../../src/nostr/client", () => ({
  getCurrentUser: () => ({ pubkey: ME }),
  fetchOwnEvents: async (_pk: string, _f: unknown, options: { onAnswered?: (urls: Set<string>) => void }) => {
    options.onAnswered?.(new Set(["one", "two"]));
    return relay.events;
  },
  getCoreRelayUrls: () => [],
  mergeRelayUrls: (...lists: string[][]) => lists.flat(),
  subscribeToEvents: () => ({ unsubscribe: () => {} }),
  createEvent: (kind: number, content: string, tags: string[][]) => ({ kind, content, tags }),
  signWithTimeout: async () => {
    signer.signs++;
    if (signer.refuses) throw new Error("User rejected");
  },
  publishEvent: async (event: { id?: string; created_at?: number; content: string; tags: string[][] }) => {
    if (signer.publishFails) {
      signer.failed++;
      throw new Error("offline");
    }
    event.id = `sent-${published.length}`;
    published.push(event);
    return new Set();
  },
}));
// "Encryption" is the identity here, so the relay copy can be read back.
vi.mock("../../src/nostr/encryption", () => ({
  hasNip44Support: () => true,
  encryptMessage: async (_pk: string, text: string) => text,
  decryptMessage: async (_pk: string, text: string) => {
    signer.decrypts++;
    return text;
  },
}));
vi.mock("../../src/nostr/signerCheck", async (original) => ({
  ...(await original<typeof import("../../src/nostr/signerCheck")>()),
  signerConfirmed: async () => signer.confirmed,
}));

// A plain in-memory localStorage (tests run in Node).
const memory = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => void memory.set(k, String(v)),
    removeItem: (k: string) => void memory.delete(k),
    clear: () => memory.clear(),
  },
});

const store = await import("../../src/prizes/prizeStore");
const { decodeLedger, encodeLedger } = await import("../../src/prizes/ledgerCodec");
const { emptyLedger } = await import("../../src/prizes/ledger");

function move(player: string, coords: string[], extra: Partial<MoveHistory> = {}): MoveHistory {
  return { player, word: "WORD", score: 10, coords, ...extra };
}

function game(history: MoveHistory[], meta: Partial<GameState["meta"]> = {}, gameId = "g1"): GameState {
  return {
    meta: { gameId, playerOne: ME, playerTwo: OPP, status: "active", ...meta },
    turn: { index: history.length, activePlayer: ME, timestamp: 0, lastMoveHash: "" },
    board: {},
    scoring: { p1Score: 0, p2Score: 0, history },
    tileBag: [],
  };
}

/** Runs any due publish to completion (compression uses real async work). */
async function settle() {
  await vi.advanceTimersByTimeAsync(5000);
  await new Promise((r) => queueMicrotask(() => r(undefined)));
  await new Promise((r) => queueMicrotask(() => r(undefined)));
}

/** Five of my moves, with the opponent's in between. */
const fiveMoves = Array.from({ length: 10 }, (_, i) =>
  i % 2 === 0 ? move(ME, [`${i},7`]) : move(OPP, [`${i},8`]),
);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  localStorage.clear();
  relay.events = [];
  published.length = 0;
  Object.assign(signer, { decrypts: 0, confirmed: true, publishFails: false, failed: 0, signs: 0, refuses: false });
  await store.startPrizeLedger(ME);
});

afterEach(() => {
  store.stopPrizeLedger();
  vi.useRealTimers();
});

describe("prize store", () => {
  it("counts each turn once and keeps the ledger on the device", () => {
    store.recordGameState(game(fiveMoves.slice(0, 4)));
    store.recordGameState(game(fiveMoves.slice(0, 4)));
    const g = store.getPrizeLedger().games.g1;
    expect(Object.keys(g.moves)).toEqual(["0", "2"]);
    expect(localStorage.getItem(`wwz_prize_ledger_dev_${ME}`)).toContain('"g1"');
  });

  it("ignores games I'm not in", () => {
    store.recordGameState(game(fiveMoves, { playerOne: OPP, playerTwo: "c".repeat(64) }));
    expect(store.getPrizeLedger().games).toEqual({});
  });

  it("publishes when a game ends, not after every move, and awards levels", async () => {
    store.recordGameState(game(fiveMoves.slice(0, 6)));
    await settle();
    expect(published).toHaveLength(0);

    const awarded = store.recordGameState(game(fiveMoves, { status: "completed", winner: ME }), {
      createdAt: 1_900_000_000,
    });
    expect(awarded).toEqual(expect.arrayContaining(["wordsmith-1", "challenger-1", "rack-star-1"]));
    expect(store.getPrizeLedger().unseen).toEqual(expect.arrayContaining(awarded));

    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(published).toHaveLength(1));
    expect(published[0].tags).toEqual([
      ["d", "wordswithzaps/prizes-dev"],
      ["encryption", "nip44"],
    ]);
  });

  it("merges the relay copy at start, and publishes only if the relay was behind", async () => {
    store.stopPrizeLedger();
    const remote = emptyLedger();
    remote.earned = { "zapathon-1": 1_800_000_000 };
    relay.events = [{ created_at: 1_800_000_000, content: await encodeLedger(remote) }];
    await store.startPrizeLedger(ME);
    expect(store.getPrizeLedger().earned).toEqual({ "zapathon-1": 1_800_000_000 });
    await settle();
    expect(published).toHaveLength(0);
  });

  it("leaves an unreadable relay copy alone", async () => {
    store.stopPrizeLedger();
    localStorage.setItem(`wwz_prize_ledger_dev_${ME}`, JSON.stringify({ ...emptyLedger(), earned: { "wordsmith-1": 5 } }));
    relay.events = [{ created_at: 1_800_000_000, content: '{"v":2,"games":{}}' }];
    await store.startPrizeLedger(ME);
    await settle();
    expect(published).toHaveLength(0);
    expect(store.getPrizeLedger().earned).toEqual({ "wordsmith-1": 5 });
  });

  /** Close the app and open it again on the same device. */
  async function reopen() {
    store.stopPrizeLedger();
    await store.startPrizeLedger(ME);
  }

  it("decrypts a relay copy once, and again only when it changes", async () => {
    const remote = emptyLedger();
    remote.earned = { "zapathon-1": 1_800_000_000 };
    relay.events = [{ id: "one", created_at: 1_800_000_000, content: await encodeLedger(remote) }];
    await reopen();
    await reopen();
    expect(signer.decrypts).toBe(1);
    expect(store.getPrizeLedger().earned).toEqual({ "zapathon-1": 1_800_000_000 });

    remote.earned["wordsmith-1"] = 1_800_000_005;
    relay.events = [{ id: "two", created_at: 1_800_000_009, content: await encodeLedger(remote) }];
    await reopen();
    expect(signer.decrypts).toBe(2);
    expect(Object.keys(store.getPrizeLedger().earned)).toHaveLength(2);
  });

  it("decrypts again when the ledger on this device is gone", async () => {
    const remote = emptyLedger();
    remote.earned = { "zapathon-1": 1_800_000_000 };
    relay.events = [{ id: "one", created_at: 1_800_000_000, content: await encodeLedger(remote) }];
    await reopen();
    store.stopPrizeLedger();
    localStorage.removeItem(`wwz_prize_ledger_dev_${ME}`);
    await store.startPrizeLedger(ME);
    expect(signer.decrypts).toBe(2);
    expect(store.getPrizeLedger().earned).toEqual({ "zapathon-1": 1_800_000_000 });
  });

  it("sends unsent changes at the next start, without decrypting again", async () => {
    relay.events = [{ id: "one", created_at: 1_800_000_000, content: await encodeLedger(emptyLedger()) }];
    await reopen();
    signer.publishFails = true;
    store.recordGameState(game(fiveMoves, { status: "completed", winner: ME }));
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(signer.failed).toBe(1));
    expect(published).toHaveLength(0);

    signer.publishFails = false;
    await reopen();
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(published).toHaveLength(1));
    expect(signer.decrypts).toBe(1);

    // Its own copy comes back from the relays: nothing to read or send.
    await vi.waitFor(() =>
      expect(JSON.parse(localStorage.getItem(`wwz_prize_ledger_dev_${ME}_sync2`) ?? "{}")).toMatchObject({
        mergedId: "sent-0",
        unsent: false,
      }),
    );
    relay.events = [{ id: "sent-0", created_at: 1_900_000_000, content: published[0].content }];
    await reopen();
    await vi.advanceTimersByTimeAsync(5000);
    expect(signer.decrypts).toBe(1);
    expect(published).toHaveLength(1);
  });

  it("doesn't ask to send again on every visit after a no, only with the next result", async () => {
    signer.refuses = true;
    store.recordGameState(game(fiveMoves, { status: "completed", winner: ME }));
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(signer.signs).toBe(1));
    await settle();
    for (let visit = 0; visit < 3; visit++) {
      await reopen();
      await settle();
    }
    expect(signer.signs).toBe(1);

    signer.refuses = false;
    store.recordGameState(game(fiveMoves, { status: "completed", winner: ME }, "g2"));
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(published).toHaveLength(1));
  });

  it("asks the signer for nothing until it confirms the account", async () => {
    signer.confirmed = false;
    relay.events = [{ id: "one", created_at: 1_800_000_000, content: await encodeLedger(emptyLedger()) }];
    await reopen();
    store.recordGameState(game(fiveMoves, { status: "completed", winner: ME }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(signer.decrypts).toBe(0);
    expect(published).toHaveLength(0);

    signer.confirmed = true;
    await reopen();
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(published).toHaveLength(1));
    expect(signer.decrypts).toBe(1);
  });

  it("sends a reset of computer wins, and the relays' old copy can't undo it", async () => {
    const id = "practice:computer:easy";
    const won = game(fiveMoves, { playerTwo: id, status: "completed", winner: ME });
    store.recordGameState(won, { source: "practice", difficulty: "easy", createdAt: 1_700_000_000 });
    expect(store.getPrizeLedger().earned).toHaveProperty("shuffler");
    const old = await encodeLedger(store.getPrizeLedger());

    store.resetComputerWins();
    expect(store.getPrizeLedger().earned).not.toHaveProperty("shuffler");
    // The finished game is still saved in this browser, and gets counted again.
    store.recordGameState(won, { source: "practice", difficulty: "easy", createdAt: 1_700_000_000 });
    expect(store.getPrizeLedger().earned).not.toHaveProperty("shuffler");
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(published).toHaveLength(1));
    expect((await decodeLedger(published[0].content))?.computerResetAt).toBeGreaterThan(1_700_000_000);

    relay.events = [{ id: "old", created_at: 2_000_000_000, content: old }];
    await reopen();
    expect(store.getPrizeLedger().earned).not.toHaveProperty("shuffler");
  });
});
