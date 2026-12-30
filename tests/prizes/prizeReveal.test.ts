import { describe, expect, it } from "vitest";
import { revealable, revealTiles } from "../../src/components/PrizeReveal";

describe("prize reveal", () => {
  it("shows the highest new level per family, in catalog order", () => {
    const tiles = revealTiles(["zapathon-1", "wordsmith-1", "wordsmith-2", "nope-9"]);
    expect(tiles.map((t) => [t.family.id, t.level, t.info.name])).toEqual([
      ["wordsmith", 2, "Wordsmith Level 2"],
      ["zapathon", 1, "Zapathon Level 1"],
    ]);
  });

  it("shows only Get Good after a game against the computer", () => {
    const ids = ["wordsmith-2", "challenger-3", "zapathon-1", "shuffler", "over-9000"];
    expect(revealable(ids, true)).toEqual(["shuffler", "over-9000"]);
    expect(revealable(ids, false)).toEqual(ids);
  });

  it("shows nothing when there's nothing new", () => {
    expect(revealTiles([])).toEqual([]);
  });
});
