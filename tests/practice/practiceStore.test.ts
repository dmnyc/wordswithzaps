import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameState } from "../../src/types/game";
import { RACK_SIZE, TILE_DISTRIBUTION } from "../../src/engine/constants";
import { emptyLedger, tallyGame, type PrizeLedger } from "../../src/prizes/ledger";
import { awardPrizes, computeProgress, gamestrPrizeIds } from "../../src/prizes/rules";
import {
  clearPracticeSession,
  createPracticeSession,
  getComputerLabel,
  getComputerPicture,
  getComputerPlayerId,
  getDefaultPracticeDifficulty,
  getDifficultyStatuses,
  isComputerPlayCollapsed,
  isComputerPlayerId,
  isDifficultyUnlocked,
  isUntouchedSession,
  loadPracticeSession,
  markPracticeInGame,
  setComputerPlayCollapsed,
} from "../../src/practice/practiceStore";

const ME = "a".repeat(64);
const OTHER = "b".repeat(64);
const TOTAL_TILES = Object.values(TILE_DISTRIBUTION).reduce((a, b) => a + b, 0);

function installMockStorage(): Map<string, string> {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  });
  return store;
}

function makeFinishedPracticeState(
  gameId: string,
  difficulty: "easy" | "medium" | "hard" | "max",
  outcome: "won" | "lost" | "tied" | "resigned",
): GameState {
  const computerId = getComputerPlayerId(difficulty);
  const isResigned = outcome === "resigned";
  const winner =
    outcome === "won"
      ? ME
      : outcome === "lost" || isResigned
        ? computerId
        : undefined;
  return {
    meta: {
      gameId,
      playerOne: ME,
      playerTwo: computerId,
      status: isResigned ? "abandoned" : "completed",
      winner,
    },
    turn: {
      index: 10,
      activePlayer: ME,
      timestamp: Date.now(),
      lastMoveHash: "",
    },
    board: {},
    scoring: {
      p1Score: outcome === "won" ? 200 : 100,
      p2Score: outcome === "lost" ? 200 : 100,
      history: Array.from({ length: 10 }, (_, i) => ({
        player: i % 2 === 0 ? ME : computerId,
        word: "CAT",
        score: 20,
        coords: [`${i},7`, `${i},8`, `${i},9`],
      })),
    },
    tileBag: [],
  };
}

function recordPracticeResult(
  ledger: PrizeLedger,
  state: GameState,
  difficulty: "easy" | "medium" | "hard" | "max",
  endedAt = 2_000,
): { ledger: PrizeLedger; awarded: string[] } {
  const entry = tallyGame(ledger.games[state.meta.gameId], {
    state,
    me: ME,
    source: "practice",
    difficulty,
    endedAt,
  });
  const updated: PrizeLedger = {
    ...ledger,
    games: { ...ledger.games, [state.meta.gameId]: entry },
  };
  return awardPrizes(updated, endedAt);
}

describe("practiceStore", () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = installMockStorage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("creates, persists under a wwz_ key, resumes, and clears local Practice sessions", () => {
    const created = createPracticeSession(ME, "easy");
    expect(created.difficulty).toBe("easy");
    expect(created.humanRack).toHaveLength(RACK_SIZE);
    expect(created.computerRack).toHaveLength(RACK_SIZE);
    expect(created.state.tileBag).toHaveLength(TOTAL_TILES - 2 * RACK_SIZE);
    expect(created.state.meta.playerOne).toBe(ME);
    expect(isComputerPlayerId(created.state.meta.playerTwo)).toBe(true);
    expect(created.inGame).toBe(true);

    // Stored under a wwz_ localStorage key, scoped per player
    const keys = Array.from(store.keys());
    expect(keys).toHaveLength(1);
    expect(keys[0].startsWith("wwz_")).toBe(true);
    expect(loadPracticeSession(OTHER)).toBeNull();

    const loaded = loadPracticeSession(ME);
    expect(loaded).toEqual(created);

    markPracticeInGame(ME, false);
    expect(loadPracticeSession(ME)?.inGame).toBe(false);

    clearPracticeSession(ME);
    expect(loadPracticeSession(ME)).toBeNull();
  });

  it("names each computer player", () => {
    for (const level of ["easy", "medium", "hard"] as const) {
      expect(existsSync(`public${getComputerPicture(level)}`)).toBe(true);
    }
    expect(getComputerLabel("easy")).toBe("Rita Boock (Easy)");
    expect(getComputerLabel("medium")).toBe("Paige Turner (Medium)");
    expect(getComputerLabel("hard")).toBe("Theo Sorice (Hard)");
  });

  it("unlocks Medium after beating Easy, Hard after beating Medium, and keeps Challenger/Rack Star/Gamestr clean", () => {
    let ledger = emptyLedger();

    // New player: only Easy unlocked
    expect(isDifficultyUnlocked("easy", ledger)).toBe(true);
    expect(isDifficultyUnlocked("medium", ledger)).toBe(false);
    expect(isDifficultyUnlocked("hard", ledger)).toBe(false);
    expect(getDefaultPracticeDifficulty(ledger)).toBe("easy");

    // Losing, tying, or resigning Easy does not unlock Medium
    for (const outcome of ["lost", "tied", "resigned"] as const) {
      const res = recordPracticeResult(
        ledger,
        makeFinishedPracticeState(`easy-${outcome}`, "easy", outcome),
        "easy",
      );
      ledger = res.ledger;
      expect(isDifficultyUnlocked("medium", ledger)).toBe(false);
    }

    // Beating Easy unlocks Medium and awards Shuffler
    const beatEasy = recordPracticeResult(
      ledger,
      makeFinishedPracticeState("easy-win", "easy", "won"),
      "easy",
    );
    ledger = beatEasy.ledger;
    expect(beatEasy.awarded).toContain("shuffler");
    expect(isDifficultyUnlocked("medium", ledger)).toBe(true);
    expect(isDifficultyUnlocked("hard", ledger)).toBe(false);
    expect(getDefaultPracticeDifficulty(ledger)).toBe("medium");

    // Beating Medium unlocks Hard and awards Word Nerd
    const beatMedium = recordPracticeResult(
      ledger,
      makeFinishedPracticeState("medium-win", "medium", "won"),
      "medium",
    );
    ledger = beatMedium.ledger;
    expect(beatMedium.awarded).toContain("word-nerd");
    expect(isDifficultyUnlocked("hard", ledger)).toBe(true);
    expect(getDefaultPracticeDifficulty(ledger)).toBe("hard");
    // Wordtron isn't mentioned yet
    expect(getDifficultyStatuses(ledger).some((s) => s.difficulty === "max")).toBe(false);

    // Beating Hard awards Genius
    const beatHard = recordPracticeResult(
      ledger,
      makeFinishedPracticeState("hard-win", "hard", "won"),
      "hard",
    );
    ledger = beatHard.ledger;
    expect(beatHard.awarded).toContain("genius");

    const statuses = getDifficultyStatuses(ledger);
    expect(statuses.slice(0, 3).every((s) => s.unlocked && s.beaten)).toBe(true);

    // Only now does Wordtron exist
    expect(statuses.map((s) => s.difficulty)).toEqual(["easy", "medium", "hard", "max"]);
    expect(statuses[3]).toMatchObject({ unlocked: true, beaten: false });
    expect(getDefaultPracticeDifficulty(ledger)).toBe("max");
    const beatMax = recordPracticeResult(
      ledger,
      makeFinishedPracticeState("max-win", "max", "won"),
      "max",
    );
    ledger = beatMax.ledger;
    expect(beatMax.awarded).toContain("great-wordsmith");
    expect(getDifficultyStatuses(ledger).every((s) => s.beaten)).toBe(true);

    // Practice games must NEVER count toward Challenger or Rack Star
    const progress = computeProgress(ledger);
    expect(progress.challenger.value).toBe(0);
    expect(progress.challenger.level).toBe(0);
    expect(progress["rack-star"].value).toBe(0);
    expect(progress["rack-star"].level).toBe(0);
    expect(progress["get-good"].level).toBe(3);

    // Get Good prize IDs must NEVER go to Gamestr
    const toGamestr = gamestrPrizeIds(ledger);
    expect(toGamestr).not.toContain("shuffler");
    expect(toGamestr).not.toContain("word-nerd");
    expect(toGamestr).not.toContain("genius");
    expect(toGamestr).not.toContain("great-wordsmith");
  });
});

describe("a game nobody has played in", () => {
  it("is untouched until the first turn", () => {
    installMockStorage();
    const session = createPracticeSession(ME, "easy");
    expect(isUntouchedSession(session)).toBe(true);
    session.state.turn.index = 1;
    expect(isUntouchedSession(session)).toBe(false);
  });

  it("remembers a folded Computer Play for each player", () => {
    expect(isComputerPlayCollapsed(ME)).toBe(false);
    setComputerPlayCollapsed(ME, true);
    expect(isComputerPlayCollapsed(ME)).toBe(true);
    expect(isComputerPlayCollapsed(OTHER)).toBe(false);
    setComputerPlayCollapsed(ME, false);
    expect(isComputerPlayCollapsed(ME)).toBe(false);
  });
});
