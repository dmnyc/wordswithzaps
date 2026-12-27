import { buildTurnShareText } from "../../src/utils/turnShareText";
import { describe, it, expect } from "vitest";
import { GameEngine } from "../../src/engine/GameEngine";
import {
  buildGameHistoryReport,
  computeBracketedMoveTimeBounds,
  formatMoveTimeRange,
  formatMoveTimestamp,
  inferMoveTimestampsFromThreadPosts,
  inferMoveTimestampsFromZaps,
  normalizeMoveTimestamp,
  repairUncreditedBonusWords,
} from "../../src/utils/moveHistory";
import { bonusRunsOnBoard } from "../../src/utils/moveCard";
import type { GameState } from "../../src/types/game";

const P1 = "p1_pubkey_hex";
const P2 = "p2_pubkey_hex";

function makeBaseState(overrides?: Partial<GameState>): GameState {
  return {
    meta: {
      gameId: "game-1",
      playerOne: P1,
      playerTwo: P2,
      status: "active",
    },
    turn: {
      index: 0,
      activePlayer: P1,
      timestamp: 1_700_000_000_000,
      lastMoveHash: "",
    },
    board: {},
    scoring: {
      p1Score: 0,
      p2Score: 0,
      history: [],
    },
    tileBag: ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"],
    ...overrides,
  };
}

describe("GameEngine stored history & buildGameHistoryReport", () => {
  it("records bonus words, Zap square bonus, Zapathon, wordScores, and timestamp on applyMove", () => {
    const initial = makeBaseState();
    // Play BITCOIN horizontally across center (7,7 = ZAP, 10,7 = QL) using all 7 tiles!
    const placements = [
      { x: 5, y: 7, letter: "B" },
      { x: 6, y: 7, letter: "I" },
      { x: 7, y: 7, letter: "T" }, // ZAP (+21)
      { x: 8, y: 7, letter: "C" },
      { x: 9, y: 7, letter: "O" },
      { x: 10, y: 7, letter: "I" }, // QL
      { x: 11, y: 7, letter: "N" },
    ];

    const { state } = GameEngine.applyMove(initial, placements, P1, "ev0");
    expect(state.scoring.history).toHaveLength(1);
    const entry = state.scoring.history[0];
    expect(entry.word).toBe("BITCOIN");
    expect(entry.bonusWords).toEqual(["BITCOIN"]);
    expect(entry.bingo).toBe(true);
    expect(entry.zapBonus).toBe(21);
    expect(entry.wordScores).toEqual([
      { word: "BITCOIN", score: entry.score - 42, isBonus: true },
    ]);
    expect(typeof entry.timestamp).toBe("number");

    const report = buildGameHistoryReport(state);
    expect(report.isComplete).toBe(true);
    expect(report.rows).toHaveLength(1);

    const row = report.rows[0];
    expect(row.turnNumber).toBe(1);
    expect(row.kind).toBe("move");
    expect(row.playerTotalAfter).toBe(entry.score);
    expect(row.words).toEqual([
      {
        word: "BITCOIN",
        score: entry.score - 42,
        isBonus: true,
        family: "bitcoin",
      },
    ]);
    expect(row.bonuses.map((b) => b.type)).toEqual([
      "bonus-bitcoin",
      "zapathon",
      "zap",
      "ql",
    ]);
    expect(report.p1Summary.bonusWords).toBe(1);
    expect(report.p1Summary.zapathons).toBe(1);
  });

  it("derives multipliers, Zap bonus, Nostr bonus words, and running totals for legacy history entries", () => {
    const state = makeBaseState({
      turn: {
        index: 4,
        activePlayer: P1,
        timestamp: 1_700_000_000_000,
        lastMoveHash: "ev4",
      },
      scoring: {
        p1Score: 41,
        p2Score: 36,
        history: [
          {
            player: P1,
            word: "ROOM",
            score: 41,
            coords: ["7,7", "8,7", "9,7", "10,7"], // 7,7 ZAP, 10,7 QL
          },
          {
            player: P2,
            word: "NOSTR",
            score: 36,
            coords: ["8,6", "8,8", "8,9", "8,10"], // 8,6 DL, 8,8 DL
            bonusWords: ["NOSTR"],
            bonusWordCoords: ["8,6", "8,7", "8,8", "8,9", "8,10"],
          },
          {
            player: P1,
            word: "(EXCHANGE 3)",
            score: 0,
            coords: [],
          },
          {
            player: P2,
            word: "(PASS)",
            score: 0,
            coords: [],
          },
        ],
      },
    });

    const report = buildGameHistoryReport(state);
    expect(report.rows).toHaveLength(4);

    // Move 1: legacy ZAP + QL inferred from coords
    expect(report.rows[0].bonuses.map((b) => b.label)).toEqual(["Zap +21", "QL"]);
    expect(report.rows[0].playerTotalAfter).toBe(41);

    // Move 2: Nostr bonus word + 2x DL inferred from coords
    expect(report.rows[1].words[0]).toEqual({
      word: "NOSTR",
      isBonus: true,
      family: "nostr",
    });
    expect(report.rows[1].bonuses.map((b) => b.label)).toEqual([
      "Nostr 2×",
      "2× DL",
    ]);
    expect(report.rows[1].playerTotalAfter).toBe(36);

    // Move 3 & 4: exchange and pass
    expect(report.rows[2].kind).toBe("exchange");
    expect(report.rows[2].exchangeCount).toBe(3);
    expect(report.rows[3].kind).toBe("pass");
  });

  it("computes end-of-game rack adjustment when final scores differ from turn sum", () => {
    const state = makeBaseState({
      meta: {
        gameId: "game-2",
        playerOne: P1,
        playerTwo: P2,
        status: "completed",
        winner: P1,
      },
      turn: {
        index: 2,
        activePlayer: P2,
        timestamp: 1_700_000_000_000,
        lastMoveHash: "ev2",
      },
      scoring: {
        p1Score: 52, // +11 rack bonus
        p2Score: 19, // -11 rack penalty
        history: [
          { player: P1, word: "ZAP", score: 41, coords: ["7,7", "8,7", "9,7"] },
          { player: P2, word: "SAT", score: 30, coords: ["8,6", "8,8"] },
        ],
      },
    });

    const report = buildGameHistoryReport(state);
    expect(report.endAdjustment).toEqual({ p1Delta: 11, p2Delta: -11 });
  });

  it("timestamps passes and exchanges, falls back to turn.timestamp on latest legacy move, and formats dates", () => {
    const base = makeBaseState();
    const afterPass = GameEngine.applyPass(base, P1, "ev1");
    expect(typeof afterPass.scoring.history[0].timestamp).toBe("number");
    expect(afterPass.scoring.history[0].timestamp).toBe(afterPass.turn.timestamp);

    const { state: afterExchange } = GameEngine.exchangeTiles(
      afterPass,
      ["A", "B"],
      ["A", "B", "C", "D", "E", "F", "G"],
      P2,
      "ev2",
    );
    expect(typeof afterExchange.scoring.history[1].timestamp).toBe("number");
    expect(afterExchange.scoring.history[1].timestamp).toBe(
      afterExchange.turn.timestamp,
    );

    // Legacy history without per-entry timestamp falls back to turn.timestamp on latest move only
    const legacy = makeBaseState({
      turn: {
        index: 2,
        activePlayer: P1,
        timestamp: 1_796_833_619_947,
        lastMoveHash: "ev2",
      },
      scoring: {
        p1Score: 10,
        p2Score: 12,
        history: [
          { player: P1, word: "CAT", score: 10, coords: ["7,7", "8,7", "9,7"] },
          { player: P2, word: "DOG", score: 12, coords: ["8,6", "8,8"] },
        ],
      },
    });
    const report = buildGameHistoryReport(legacy);
    expect(report.rows[0].timestamp).toBeUndefined();
    expect(report.rows[1].timestamp).toBe(1_796_833_619_947);

    // Seconds vs milliseconds normalization and formatting
    expect(normalizeMoveTimestamp(1_796_833_619)).toBe(1_796_833_619_000);
    const now = new Date(2026, 11, 9, 15, 30, 0).getTime();
    const today = new Date(2026, 11, 9, 11, 15, 0).getTime();
    const yesterday = new Date(2026, 11, 8, 16, 45, 0).getTime();
    const earlier = new Date(2026, 10, 20, 9, 5, 0).getTime();

    expect(formatMoveTimestamp(today, now)?.label).toMatch(/^Today, 11:15/);
    expect(formatMoveTimestamp(yesterday, now)?.label).toMatch(/^Yesterday,/);
    expect(formatMoveTimestamp(earlier, now)?.label).toMatch(/Nov 20/);
  });
});

describe("repairUncreditedBonusWords", () => {
  it("retroactively credits HODL (+15 pts), highlights all 4 tiles, and is idempotent", () => {
    const state = makeBaseState({
      turn: {
        index: 2,
        activePlayer: P1,
        timestamp: 1_700_000_000_000,
        lastMoveHash: "ev2",
      },
      board: {
        "7,7": "R",
        "8,7": "O",
        "9,7": "O",
        "10,7": "M",
        "8,6": "H",
        "8,8": "D",
        "8,9": "L",
      },
      scoring: {
        p1Score: 41,
        p2Score: 15,
        history: [
          {
            player: P1,
            word: "ROOM",
            score: 41,
            coords: ["7,7", "8,7", "9,7", "10,7"],
          },
          {
            player: P2,
            word: "HODL",
            score: 15,
            coords: ["8,6", "8,8", "8,9"],
          },
        ],
      },
    });

    const first = repairUncreditedBonusWords(state);
    expect(first.credited).toEqual([
      {
        turnNumber: 2,
        word: "HODL",
        player: P2,
        pointsAdded: 15,
        coords: ["8,6", "8,7", "8,8", "8,9"],
      },
    ]);
    expect(first.state.scoring.p1Score).toBe(41);
    expect(first.state.scoring.p2Score).toBe(30);
    expect(first.state.scoring.history[1].score).toBe(30);
    expect(first.state.scoring.history[1].bonusWords).toEqual(["HODL"]);
    expect(first.state.scoring.history[1].bonusWordCoords).toEqual([
      "8,6",
      "8,7",
      "8,8",
      "8,9",
    ]);

    // Board bonus highlighting now marks all 4 HODL tiles as Bitcoin bonus tiles
    const runs = bonusRunsOnBoard(
      first.state.board,
      first.state.scoring.history,
    );
    expect(runs.get("8,6")).toEqual({ kind: "bitcoin", x0: 8, y0: 6, x1: 8, y1: 9 });
    expect(runs.get("8,7")).toEqual({ kind: "bitcoin", x0: 8, y0: 6, x1: 8, y1: 9 });
    expect(runs.get("8,8")).toEqual({ kind: "bitcoin", x0: 8, y0: 6, x1: 8, y1: 9 });
    expect(runs.get("8,9")).toEqual({ kind: "bitcoin", x0: 8, y0: 6, x1: 8, y1: 9 });

    // History report shows Bitcoin 2x badge
    const report = buildGameHistoryReport(first.state);
    expect(report.rows[1].bonuses.some((b) => b.type === "bonus-bitcoin")).toBe(
      true,
    );
    expect(report.p2Summary.bonusWords).toBe(1);

    // Idempotent: second call makes no changes
    const second = repairUncreditedBonusWords(first.state);
    expect(second.credited).toEqual([]);
    expect(second.state).toBe(first.state);
  });

  it("credits only the uncredited bonus word in a multi-word move without doubling non-bonus words", () => {
    // Move 1: ROOM at (7,7..10,7)
    // Move 2: places H at (8,6)[DL], D at (8,8)[DL], L at (8,9) AND also forms "DO" if O was at (9,8)
    // HODL = H(4*2=8) + O(1) + D(2*2=4) + L(2) = 15
    // DO   = D(2*2=4) + O(1) = 5 -> total legacy score = 20
    const state = makeBaseState({
      turn: {
        index: 2,
        activePlayer: P1,
        timestamp: 1_700_000_000_000,
        lastMoveHash: "ev2",
      },
      board: {
        "7,7": "R",
        "8,7": "O",
        "9,7": "O",
        "10,7": "M",
        "9,8": "O",
        "8,6": "H",
        "8,8": "D",
        "8,9": "L",
      },
      scoring: {
        p1Score: 41,
        p2Score: 20,
        history: [
          {
            player: P1,
            word: "ROOM",
            score: 41,
            coords: ["7,7", "8,7", "9,7", "10,7"],
          },
          {
            player: P2,
            word: "HODL, DO",
            score: 20,
            coords: ["8,6", "8,8", "8,9"],
          },
        ],
      },
    });

    const result = repairUncreditedBonusWords(state);
    expect(result.credited).toHaveLength(1);
    expect(result.credited[0].word).toBe("HODL");
    expect(result.credited[0].pointsAdded).toBe(15);
    expect(result.state.scoring.p2Score).toBe(35);
    expect(result.state.scoring.history[1].score).toBe(35);
  });

  it("locates bonus word coords even after a later turn extends the word on the board", () => {
    // Turn 1: RELAY at (7,7..11,7) — uncredited (7,7=ZAP +21, 10,7=QL)
    // Turn 2: opponent adds S at (12,7) making RELAYS (already credited)
    const state = makeBaseState({
      turn: {
        index: 2,
        activePlayer: P1,
        timestamp: 1_700_000_000_000,
        lastMoveHash: "ev2",
      },
      board: {
        "7,7": "R",
        "8,7": "E",
        "9,7": "L",
        "10,7": "A",
        "11,7": "Y",
        "12,7": "S",
      },
      scoring: {
        p1Score: 34,
        p2Score: 20,
        history: [
          {
            player: P1,
            word: "RELAY",
            score: 34,
            coords: ["7,7", "8,7", "9,7", "10,7", "11,7"],
          },
          {
            player: P2,
            word: "RELAYS",
            score: 20,
            coords: ["12,7"],
            bonusWords: ["RELAYS"],
            bonusWordCoords: ["7,7", "8,7", "9,7", "10,7", "11,7", "12,7"],
          },
        ],
      },
    });

    const result = repairUncreditedBonusWords(state);
    expect(result.credited).toHaveLength(1);
    expect(result.credited[0]).toEqual({
      turnNumber: 1,
      word: "RELAY",
      player: P1,
      pointsAdded: 34,
      coords: ["7,7", "8,7", "9,7", "10,7", "11,7"],
    });
    expect(result.state.scoring.p1Score).toBe(68);
    expect(result.state.scoring.p2Score).toBe(20);
    expect(result.state.scoring.history[0].bonusWordCoords).toEqual([
      "7,7",
      "8,7",
      "9,7",
      "10,7",
      "11,7",
    ]);
  });
});

describe("a turn spent on a hint", () => {
  const hintState = makeBaseState({
    scoring: {
      p1Score: 0,
      p2Score: 0,
      history: [
        { player: P1, word: "(HINT)", score: 0, coords: [] },
        { player: P2, word: "(PASS)", score: 0, coords: [] },
      ],
    },
  });

  it("is its own kind of turn and dates from its thread post", () => {
    const { rows } = buildGameHistoryReport(hintState);
    expect(rows[0]).toMatchObject({ kind: "hint", words: [], score: 0 });
    const post = (content: string) => [{ pubkey: P1, content, created_at: 1_699_999_000 }];
    const text = buildTurnShareText(
      { word: "", points: 0, isFirstMove: false, kind: "skip", skipReason: "hint" },
      { gameLink: "https://example.com" },
    );
    expect(inferMoveTimestampsFromThreadPosts(rows, post(text)).size).toBe(1);
    expect(inferMoveTimestampsFromThreadPosts(rows, post("I just passed my turn")).size).toBe(0);
  });
});

describe("inferMoveTimestampsFromThreadPosts", () => {
  it("recovers timestamps for legacy moves from thread post text and imeta alt, including repaired bonus words and skips", () => {
    const state = makeBaseState({
      turn: {
        index: 5,
        activePlayer: P2,
        timestamp: 1_700_005_000_000,
        lastMoveHash: "ev5",
      },
      scoring: {
        p1Score: 55,
        p2Score: 30,
        history: [
          { player: P1, word: "ROOM", score: 41, coords: ["7,7", "8,7", "9,7", "10,7"] },
          {
            player: P2,
            word: "HODL",
            score: 30, // retroactively doubled from 15!
            coords: ["8,6", "8,8", "8,9"],
            bonusWords: ["HODL"],
          },
          { player: P1, word: "(EXCHANGE 2)", score: 0, coords: [] },
          { player: P2, word: "SONAR, ARES", score: 16, coords: ["4,4", "5,4"] },
          { player: P1, word: "ET, ME", score: 7, coords: ["2,2", "2,3"] },
        ],
      },
    });

    const report = buildGameHistoryReport(state);
    // Turn 5 already has state.turn.timestamp; turns 1-4 are missing
    expect(report.rows[4].timestamp).toBe(1_700_005_000_000);
    expect(report.rows[0].timestamp).toBeUndefined();

    const inferred = inferMoveTimestampsFromThreadPosts(report.rows, [
      {
        pubkey: P1,
        created_at: 1_700_001_000,
        content: "I'm challenging you! I just played ROOM for 41 points.",
      },
      {
        pubkey: P2,
        created_at: 1_700_002_000,
        // Original pre-repair share post reported 15 points
        content: "I just played HODL for 15 points in #WordsWithZaps.",
      },
      {
        pubkey: P1,
        created_at: 1_700_003_000,
        content: "I just swapped tiles in #WordsWithZaps.",
      },
      {
        pubkey: P2,
        created_at: 1_700_004_000,
        // Player rewrote the note body, but imeta alt still carries the move
        content: "boom!!",
        tags: [
          [
            "imeta",
            "url https://example.com/card.png",
            "alt Tommy played SONAR for 16 points in Words With Zaps. Score: Tommy 46, You 41.",
          ],
        ],
      },
      {
        pubkey: P1,
        created_at: 1_700_005_020,
        content: "I just played ET for 7 points in #WordsWithZaps.",
      },
    ]);

    expect(inferred.get(1)).toBe(1_700_001_000_000);
    expect(inferred.get(2)).toBe(1_700_002_000_000);
    expect(inferred.get(3)).toBe(1_700_003_000_000);
    expect(inferred.get(4)).toBe(1_700_004_000_000);
    // Turn 5 already had a stored timestamp, so infer does not overwrite it
    expect(inferred.has(5)).toBe(false);
  });

  it("does not steal a later turn's post when an earlier move with the same word was not shared", () => {
    const state = makeBaseState({
      turn: {
        index: 3,
        activePlayer: P2,
        timestamp: 1_700_003_000_000,
        lastMoveHash: "ev3",
      },
      scoring: {
        p1Score: 11,
        p2Score: 10,
        history: [
          { player: P1, word: "ET", score: 4, coords: ["7,7", "8,7"] },
          { player: P2, word: "EGG", score: 10, coords: ["8,6", "8,8"] },
          { player: P1, word: "ET", score: 7, coords: ["5,5", "5,6"] },
        ],
      },
    });

    const report = buildGameHistoryReport(state);
    // Suppose turn 1 (ET for 4) was NOT shared, only turn 2 (EGG) and turn 3 (ET for 7) were shared
    const inferred = inferMoveTimestampsFromThreadPosts(report.rows, [
      {
        pubkey: P2,
        created_at: 1_700_002_000,
        content: "I just played EGG for 10 points in #WordsWithZaps.",
      },
      {
        pubkey: P1,
        created_at: 1_700_003_010,
        content: "I just played ET for 7 points in #WordsWithZaps.",
      },
    ]);

    expect(inferred.has(1)).toBe(false);
    expect(inferred.get(2)).toBe(1_700_002_000_000);
  });

  it("preserves a legacy opponent turn's turn.timestamp in GameEngine before advancing to the next turn", () => {
    const legacyOpponentTs = 1_796_833_200_000;
    const state = makeBaseState({
      turn: {
        index: 1,
        activePlayer: P2,
        timestamp: legacyOpponentTs,
        lastMoveHash: "ev1",
      },
      board: {
        "7,7": "C",
        "8,7": "A",
        "9,7": "T",
      },
      scoring: {
        p1Score: 10,
        p2Score: 0,
        // Opponent on an older client omitted entry.timestamp
        history: [{ player: P1, word: "CAT", score: 10, coords: ["7,7", "8,7", "9,7"] }],
      },
    });

    const afterPass = GameEngine.applyPass(state, P2, "ev2");
    expect(afterPass.scoring.history[0].timestamp).toBe(legacyOpponentTs);
    expect(typeof afterPass.scoring.history[1].timestamp).toBe("number");
    expect(afterPass.scoring.history[1].timestamp).toBe(afterPass.turn.timestamp);
  });

  it("recovers an unshared legacy move's timestamp from a game zap and formats bracketed ranges when no event exists", () => {
    const now = new Date(2026, 11, 9, 12, 0, 0).getTime();
    const t19 = new Date(2026, 11, 9, 11, 24, 0).getTime();
    const t20Zap = new Date(2026, 11, 9, 11, 27, 0).getTime();
    const t21 = new Date(2026, 11, 9, 11, 30, 0).getTime();

    const state = makeBaseState({
      turn: {
        index: 3,
        activePlayer: P2,
        timestamp: t21,
        lastMoveHash: "ev3",
      },
      scoring: {
        p1Score: 37,
        p2Score: 32,
        history: [
          { player: P2, word: "MOAT", score: 22, coords: ["7,7", "8,7"] },
          { player: P1, word: "AFFIX", score: 37, coords: ["7,8", "7,9"] },
          { player: P2, word: "EGG", score: 10, coords: ["9,7", "9,8"] },
        ],
      },
    });

    const report = buildGameHistoryReport(state);
    const fromThread = new Map<number, number>([[1, t19]]);

    // Without a zap, turn 2 gets a truthful bracketed window: "Today, 11:24–11:30 AM"
    const bounds = computeBracketedMoveTimeBounds(report.rows, fromThread);
    expect(bounds.get(2)).toEqual({ minTs: t19, maxTs: t21 });
    expect(formatMoveTimeRange(t19, t21, now)?.label).toBe(
      "Today, 11:24–11:30 AM",
    );

    // Multi-day range formatting
    const dec7 = new Date(2026, 11, 7, 15, 0, 0).getTime();
    const dec8 = new Date(2026, 11, 8, 9, 15, 0).getTime();
    expect(formatMoveTimeRange(dec7, dec8, now)?.label).toBe("Dec 7 – Yesterday");

    // With a game-tagged zap from P1 inside (t19, t21), turn 2 recovers the exact time
    const fromZaps = inferMoveTimestampsFromZaps(report.rows, fromThread, [
      { senderPubkey: P1, createdAt: Math.floor(t20Zap / 1000) },
    ]);
    expect(fromZaps.get(2)).toBe(t20Zap);
  });
});
