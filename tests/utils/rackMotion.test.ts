import { describe, expect, it } from "vitest";
import { matchRackTiles } from "../../src/utils/rackMotion";

describe("matchRackTiles", () => {
  it("keeps unmoved tiles still and tracks moved ones", () => {
    expect(matchRackTiles(["A", "B", "C"], ["C", "B", "A"])).toEqual([
      { kind: "slot", from: 2 },
      { kind: "slot", from: 1 },
      { kind: "slot", from: 0 },
    ]);
  });

  it("pairs duplicate letters without reusing a slot", () => {
    const m = matchRackTiles(["E", "E", "R"], ["R", "E", "E"]);
    expect(m[1]).toEqual({ kind: "slot", from: 1 });
    expect(m.map((s) => (s.kind === "slot" ? s.from : -1)).sort()).toEqual([0, 1, 2]);
  });

  it("flies tiles back from the board on Clear", () => {
    // Rack had Q, I; the cleared word used T and a blank.
    expect(matchRackTiles(["Q", "I"], ["Q", "T", "I", "BLANK"], ["T", "BLANK"])).toEqual([
      { kind: "slot", from: 0 },
      { kind: "returned", originIndex: 0 },
      { kind: "slot", from: 1 },
      { kind: "returned", originIndex: 1 },
    ]);
  });

  it("leaves new tiles with no known origin alone", () => {
    expect(matchRackTiles([], ["A"])).toEqual([{ kind: "none" }]);
  });
});
