import { describe, it, expect } from "vitest";
import { nip19 } from "nostr-tools";
import {
  countOtherOpenGames,
  filterLobbyGames,
  findStartedRematch,
  formatLobbyGameMeta,
  getGameScorePreview,
  normalizeTimestampSeconds,
  otherGamesWaitingOnMe,
} from "../../src/utils/userGames";
import type { GameSummary } from "../../src/nostr/games";
import type { NostrProfile } from "../../src/types/nostr";

const ME = "a".repeat(64);
const ALICE = "b".repeat(64);
const BOB = "c".repeat(64);
const NOW = 1_750_000_000;

function makeGame(overrides: Partial<GameSummary>): GameSummary {
  return {
    gameId: "6bf81bf9-219d-4e13-a900-dafc75dae915",
    eventId: "e".repeat(64),
    players: [ME, ALICE],
    opponentPubkey: ALICE,
    activePlayer: ME,
    status: "active",
    updatedAt: NOW - 3600,
    ...overrides,
  };
}

describe("normalizeTimestampSeconds", () => {
  it("converts millisecond timestamps to Unix seconds", () => {
    expect(normalizeTimestampSeconds(1_750_000_000_456)).toBe(1_750_000_000);
  });

  it("preserves Unix second timestamps", () => {
    expect(normalizeTimestampSeconds(1_750_000_000)).toBe(1_750_000_000);
  });

  it("returns 0 for missing or invalid timestamps", () => {
    expect(normalizeTimestampSeconds(undefined)).toBe(0);
    expect(normalizeTimestampSeconds(0)).toBe(0);
    expect(normalizeTimestampSeconds(-10)).toBe(0);
  });
});

describe("otherGamesWaitingOnMe", () => {
  it("finds active non-idle games waiting on me while excluding the current game", () => {
    const games: GameSummary[] = [
      makeGame({ gameId: "current-game", activePlayer: ME }),
      makeGame({ gameId: "waiting-1", activePlayer: ME }),
      makeGame({ gameId: "waiting-2", activePlayer: ME.toUpperCase() }),
      makeGame({ gameId: "their-turn", activePlayer: ALICE }),
      makeGame({ gameId: "completed", status: "completed", activePlayer: ME }),
      makeGame({ gameId: "abandoned", status: "abandoned", activePlayer: ME }),
      makeGame({ gameId: "deleted", status: "deleted", activePlayer: ME }),
      makeGame({
        gameId: "idle-35d",
        activePlayer: ME,
        updatedAt: NOW - 35 * 86400,
      }),
    ];

    expect(otherGamesWaitingOnMe(games, ME, "current-game", NOW)).toHaveLength(2);
    expect(otherGamesWaitingOnMe(games, ME, null, NOW)).toHaveLength(3);
  });

  it("puts the longest wait first", () => {
    const games = [
      makeGame({ gameId: "newest", updatedAt: NOW - 60 }),
      makeGame({ gameId: "oldest", updatedAt: NOW - 9000 }),
      makeGame({ gameId: "middle", updatedAt: NOW - 600 }),
    ];
    expect(otherGamesWaitingOnMe(games, ME, null, NOW).map((g) => g.gameId)).toEqual([
      "oldest",
      "middle",
      "newest",
    ]);
  });

  it("finds nothing when pubkey is missing", () => {
    expect(otherGamesWaitingOnMe([makeGame({})], null, null, NOW)).toHaveLength(0);
  });
});

describe("countOtherOpenGames", () => {
  it("counts either player's turn, but not this, finished or idle games", () => {
    const games = [
      makeGame({ gameId: "current-game", activePlayer: ME }),
      makeGame({ gameId: "mine", activePlayer: ME }),
      makeGame({ gameId: "theirs", activePlayer: ALICE }),
      makeGame({ gameId: "abandoned", status: "abandoned" }),
      makeGame({ gameId: "idle-35d", updatedAt: NOW - 35 * 86400 }),
    ];
    expect(countOtherOpenGames(games, "current-game", NOW)).toBe(2);
    expect(countOtherOpenGames(games, null, NOW)).toBe(3);
  });
});

describe("formatLobbyGameMeta", () => {
  it("formats active games with word plays, passes, swaps, and new games", () => {
    expect(
      formatLobbyGameMeta(
        makeGame({
          lastMoveWord: "QUARTZ",
          lastMoveScore: 42,
          lastMovePlayer: ME,
          updatedAt: NOW - 7200,
        }),
        ME,
        NOW,
      ),
    ).toEqual({ moveText: "You played QUARTZ (+42)", timeText: "2h ago" });

    expect(
      formatLobbyGameMeta(
        makeGame({
          lastMoveWord: "SHOW, HE",
          lastMoveScore: 18,
          lastMovePlayer: ALICE,
          updatedAt: NOW - 30,
        }),
        ME,
        NOW,
      ),
    ).toEqual({ moveText: "Played SHOW (+18)", timeText: "just now" });

    expect(
      formatLobbyGameMeta(
        makeGame({
          lastMoveWord: "(PASS)",
          lastMoveScore: 0,
          lastMovePlayer: ME,
          updatedAt: NOW - 900,
        }),
        ME,
        NOW,
      ),
    ).toEqual({ moveText: "You passed", timeText: "15m ago" });

    for (const [player, moveText] of [[ME, "You asked for a hint"], [ALICE, "Asked for a hint"]]) {
      expect(
        formatLobbyGameMeta(
          makeGame({ lastMoveWord: "(HINT)", lastMoveScore: 0, lastMovePlayer: player, updatedAt: NOW - 900 }),
          ME,
          NOW,
        ),
      ).toEqual({ moveText, timeText: "15m ago" });
    }

    expect(
      formatLobbyGameMeta(
        makeGame({
          lastMoveWord: "(EXCHANGE 3)",
          lastMoveScore: 0,
          lastMovePlayer: ALICE,
          updatedAt: NOW - 3 * 86400,
        }),
        ME,
        NOW,
      ),
    ).toEqual({ moveText: "Swapped 3", timeText: "3d ago" });

    expect(
      formatLobbyGameMeta(
        makeGame({
          lastMoveWord: null,
          turnIndex: 0,
          updatedAt: NOW - 600,
        }),
        ME,
        NOW,
      ),
    ).toEqual({ moveText: "New game", timeText: "10m ago" });
  });

  it("handles legacy cached active games without lastMoveWord", () => {
    expect(
      formatLobbyGameMeta(makeGame({ updatedAt: NOW - 3600 }), ME, NOW),
    ).toEqual({ moveText: null, timeText: "1h ago" });
  });

  it("formats ended game outcomes with short dates", () => {
    // 2025-06-15T12:00:00Z vs 2025-06-05T12:00:00Z
    const nowSec = Date.UTC(2025, 5, 15, 12, 0, 0) / 1000;
    const endedSec = Date.UTC(2025, 5, 5, 12, 0, 0) / 1000;

    expect(
      formatLobbyGameMeta(
        makeGame({
          status: "completed",
          winner: ME,
          updatedAt: endedSec,
        }),
        ME,
        nowSec,
      ),
    ).toEqual({ moveText: "Won", timeText: "Jun 5" });

    expect(
      formatLobbyGameMeta(
        makeGame({
          status: "completed",
          playerOne: ME,
          p1Score: 150,
          p2Score: 210,
          updatedAt: endedSec,
        }),
        ME,
        nowSec,
      ),
    ).toEqual({ moveText: "Lost", timeText: "Jun 5" });

    expect(
      formatLobbyGameMeta(
        makeGame({
          status: "completed",
          playerOne: ME,
          p1Score: 200,
          p2Score: 200,
          updatedAt: endedSec,
        }),
        ME,
        nowSec,
      ),
    ).toEqual({ moveText: "Tied", timeText: "Jun 5" });

    expect(
      formatLobbyGameMeta(
        makeGame({
          status: "abandoned",
          winner: ME,
          updatedAt: endedSec,
        }),
        ME,
        nowSec,
      ),
    ).toEqual({ moveText: "Won (forfeit)", timeText: "Jun 5" });

    expect(
      formatLobbyGameMeta(
        makeGame({
          status: "deleted",
          deletedBy: ME,
          updatedAt: endedSec,
        }),
        ME,
        nowSec,
      ),
    ).toEqual({ moveText: "Resigned", timeText: "Jun 5" });

    expect(
      formatLobbyGameMeta(
        makeGame({
          status: "abandoned",
          updatedAt: Date.UTC(2024, 11, 20, 12, 0, 0) / 1000,
        }),
        ME,
        nowSec,
      ),
    ).toEqual({ moveText: "Abandoned", timeText: "Dec 20, 2024" });
  });
});

describe("filterLobbyGames", () => {
  const gameAlice = makeGame({
    gameId: "6bf81bf9-219d-4e13-a900-dafc75dae915",
    opponentPubkey: ALICE,
    players: [ME, ALICE],
    lastMoveWord: "QUARTZ",
  });
  const gameBob = makeGame({
    gameId: "da15f9d7-ffda-4140-81aa-7034e247e1a5",
    opponentPubkey: BOB,
    players: [ME, BOB],
    lastMoveWord: "ZEST",
  });

  const profiles: Record<string, NostrProfile | null> = {
    [ALICE]: {
      pubkey: ALICE,
      displayName: "Seth",
      name: "sethforprivacy",
      nip05: "seth@example.com",
    },
    [BOB]: {
      pubkey: BOB,
      displayName: "nodesy",
      name: "node",
    },
  };

  it("returns all games for empty or whitespace queries", () => {
    expect(filterLobbyGames([gameAlice, gameBob], "   ", profiles, ME)).toEqual(
      [gameAlice, gameBob],
    );
  });

  it("matches by opponent displayName, name, and nip05 case-insensitively", () => {
    expect(filterLobbyGames([gameAlice, gameBob], "seth", profiles, ME)).toEqual(
      [gameAlice],
    );
    expect(
      filterLobbyGames([gameAlice, gameBob], "EXAMPLE.COM", profiles, ME),
    ).toEqual([gameAlice]);
    expect(filterLobbyGames([gameAlice, gameBob], "NODE", profiles, ME)).toEqual(
      [gameBob],
    );
  });

  it("matches by npub", () => {
    const bobNpub = nip19.npubEncode(BOB);
    expect(
      filterLobbyGames([gameAlice, gameBob], bobNpub.slice(0, 14), profiles, ME),
    ).toEqual([gameBob]);
  });

  it("matches by last move word and short ID", () => {
    expect(
      filterLobbyGames([gameAlice, gameBob], "quartz", profiles, ME),
    ).toEqual([gameAlice]);
    expect(
      filterLobbyGames([gameAlice, gameBob], "#6bf8", profiles, ME),
    ).toEqual([gameAlice]);
  });
});

describe("getGameScorePreview", () => {
  it("orients scores from player one and player two perspectives", () => {
    const asP1 = makeGame({
      playerOne: ME,
      playerTwo: ALICE,
      p1Score: 142,
      p2Score: 118,
      activePlayer: ME,
      status: "active",
    });
    expect(getGameScorePreview(asP1, ME)).toEqual({
      myScore: 142,
      opponentScore: 118,
      isEnded: false,
      isMyTurn: true,
      opponentPubkey: ALICE,
    });

    const asP2 = makeGame({
      playerOne: ALICE,
      playerTwo: ME,
      p1Score: 142,
      p2Score: 118,
      activePlayer: ALICE,
      status: "active",
    });
    expect(getGameScorePreview(asP2, ME)).toEqual({
      myScore: 118,
      opponentScore: 142,
      isEnded: false,
      isMyTurn: false,
      opponentPubkey: ALICE,
    });
  });

  it("marks ended games as ended and never as your turn", () => {
    const completed = makeGame({
      playerOne: ME,
      playerTwo: ALICE,
      p1Score: 310,
      p2Score: 280,
      activePlayer: ME,
      status: "completed",
    });
    expect(getGameScorePreview(completed, ME)).toEqual({
      myScore: 310,
      opponentScore: 280,
      isEnded: true,
      isMyTurn: false,
      opponentPubkey: ALICE,
    });
  });

  it("returns null when scores, pubkey, or participant match are missing", () => {
    expect(
      getGameScorePreview(
        makeGame({ playerOne: ME, p1Score: undefined, p2Score: 50 }),
        ME,
      ),
    ).toBeNull();
    expect(
      getGameScorePreview(
        makeGame({ playerOne: ME, p1Score: 50, p2Score: 40 }),
        null,
      ),
    ).toBeNull();
    expect(
      getGameScorePreview(
        makeGame({
          playerOne: ALICE,
          playerTwo: BOB,
          players: [ALICE, BOB],
          opponentPubkey: BOB,
          p1Score: 50,
          p2Score: 40,
        }),
        ME,
      ),
    ).toBeNull();
  });
});

describe("findStartedRematch", () => {
  const done = makeGame({ gameId: "done", status: "completed", turnIndex: 24, updatedAt: NOW });
  const next = makeGame({ gameId: "next", turnIndex: 0, updatedAt: NOW + 60 });

  it("finds the game the opponent just started, through their first turn", () => {
    expect(findStartedRematch([done, next], "done", ALICE)?.gameId).toBe("next");
    expect(findStartedRematch([done, { ...next, turnIndex: 1 }], "done", ALICE)?.gameId).toBe("next");
  });

  it("ignores games that aren't the rematch", () => {
    const others = [
      done,
      { ...next, turnIndex: 6 },
      { ...next, turnIndex: undefined },
      { ...next, updatedAt: NOW - 60 },
      { ...next, status: "completed" as const },
      { ...next, players: [ME, BOB], opponentPubkey: BOB },
    ];
    expect(findStartedRematch(others, "done", ALICE)).toBeUndefined();
  });
});
