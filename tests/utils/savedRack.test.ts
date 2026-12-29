import { describe, expect, it } from "vitest";
import { GameEngine } from "../../src/engine/GameEngine";
import { compareGameStates } from "../../src/nostr/gameStates";
import type { GameState } from "../../src/types/game";
import { rackChanges, rackFor, takeOpeningTiles, type SavedRack } from "../../src/utils/savedRack";

const [P1, P2] = ["1".repeat(64), "2".repeat(64)];
const at = (state: GameState, timestamp: number): GameState => {
  const history = state.scoring.history.map((h, i, all) =>
    i === all.length - 1 ? { ...h, timestamp } : h,
  );
  return { ...state, turn: { ...state.turn, timestamp }, scoring: { ...state.scoring, history } };
};
const start = () => {
  const game = GameEngine.initializeGame(P1, P2);
  const [rack1, tileBag] = GameEngine.drawInitialRack(game.tileBag);
  return { state: { ...game, tileBag }, rack1 };
};
const play = (state: GameState, who: string, rack: string[], when: number) => {
  const placements = rack.slice(0, 2).map((t, i) => ({
    letter: t === "BLANK" ? "A" : t, isBlank: t === "BLANK", x: 7 + i, y: 7 + state.turn.index,
  }));
  const { state: next, tilesDrawn } = GameEngine.applyMove(state, placements, who, "");
  return { state: at(next, when), rack: [...rack.slice(2), ...tilesDrawn] };
};
const sorted = (tiles: string[]) => [...tiles].sort().join();

describe("the rack that goes with a game", () => {
  const { state: opening, rack1 } = start();
  const { state: played, rack: after } = play(opening, P1, rack1, 1000);
  const saved: SavedRack = { rack: after, movedAt: 1000, previous: { rack: rack1, movedAt: 0 } };

  it("is the new one once the move is out, and the old one if it never was", () => {
    expect(rackFor(played, P1, [saved])).toBe(after);
    expect(rackFor(opening, P1, [saved])).toBe(rack1);
  });

  it("stays the old one when a pass follows a move that wasn't sent", () => {
    const passed = at(GameEngine.applyPass(opening, P1, ""), 2000);
    expect(rackFor(passed, P1, [saved])).toBe(rack1);
  });

  it("isn't guessed when the saved ones are from another turn", () => {
    const { state: later } = play(played, P1, after, 3000);
    expect(rackFor(later, P1, [saved])).toBeNull();
    const local = { rack: ["Z"], movedAt: 3000 };
    expect(rackFor(later, P1, [saved, local])).toBe(local.rack);
  });

  it("takes racks saved by older versions as they are", () => {
    expect(rackFor(played, P1, [{ rack: rack1 }])).toBe(rack1);
    expect(rackFor(played, P1, [null])).toBeNull();
  });

  it("changes with plays and swaps, not passes or hints", () => {
    const swapped = GameEngine.exchangeTiles(played, after.slice(0, 1), after, P1, "").state;
    const hinted = GameEngine.applyHint(swapped, P1, "");
    expect([opening, played, swapped, hinted].map((s) => rackChanges(s, P1).count)).toEqual([0, 1, 2, 2]);
  });
});

describe("player two's opening tiles", () => {
  const all = (s: GameState, ...racks: string[][]) =>
    sorted([
      ...s.tileBag,
      ...Object.values(s.board).map((t) => (typeof t === "string" ? t : "BLANK")),
      ...racks.flat(),
    ]);

  it("leave the bag when that step didn't go out", () => {
    const { state, rack1 } = start();
    const [rack2] = GameEngine.drawInitialRack(state.tileBag);
    const fixed = takeOpeningTiles(state, P2, rack2)!;
    expect(fixed.rack).toEqual(rack2);
    expect(fixed.changed).toBe(false);
    expect(fixed.state.tileBag).toHaveLength(85);
    expect(all(fixed.state, rack1, rack2)).toBe(all(state, rack1));
    expect(takeOpeningTiles(fixed.state, P2, rack2)).toBeNull();
  });

  it("are swapped when player one drew some of them first", () => {
    const { state, rack1 } = start();
    const [rack2] = GameEngine.drawInitialRack(state.tileBag);
    const { state: moved, rack } = play(state, P1, rack1, 1000);
    const fixed = takeOpeningTiles(moved, P2, rack2)!;
    expect(fixed.rack).toHaveLength(7);
    // Every tile is in exactly one place.
    expect(all(fixed.state, rack, fixed.rack)).toBe(all(state, rack1));
    // The same again gives the same answer.
    expect(takeOpeningTiles(moved, P2, rack2)).toEqual(fixed);
  });

  it("are left alone for player one, and once player two has played", () => {
    const { state, rack1 } = start();
    expect(takeOpeningTiles(state, P1, rack1)).toBeNull();
    const one = play(state, P1, rack1, 1000).state;
    const two = play(one, P2, one.tileBag.slice(0, 7), 2000);
    expect(takeOpeningTiles(two.state, P2, two.rack)).toBeNull();
  });
});

describe("which state is later", () => {
  const { state } = start();
  const s = (index: number, over: { status?: string; bag?: number } = {}, createdAt = 0) => ({
    createdAt,
    state: {
      ...state,
      turn: { ...state.turn, index },
      meta: { ...state.meta, status: over.status ?? "active" },
      tileBag: state.tileBag.slice(0, over.bag ?? 50),
    } as GameState,
  });
  it.each([
    ["a later turn beats a later date", s(5), s(4, {}, 999)],
    ["ended beats still going", s(4, { status: "abandoned" }), s(4, {}, 999)],
    ["a smaller bag beats a full one", s(0, { bag: 85 }), s(0, { bag: 92 }, 999)],
    ["otherwise the date decides", s(4, {}, 2), s(4, {}, 1)],
  ])("%s", (_name, a, b) => {
    expect(compareGameStates(a, b)).toBeGreaterThan(0);
    expect(compareGameStates(b, a)).toBeLessThan(0);
  });
});
