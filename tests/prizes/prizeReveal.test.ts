import { describe, expect, it } from "vitest";
import { revealTiles } from "../../src/components/PrizeReveal";

describe("prize reveal", () => {
  it("shows the highest new level per family, in catalog order", () => {
    const tiles = revealTiles(["zapathon-1", "wordsmith-1", "wordsmith-2", "nope-9"]);
    expect(tiles.map((t) => [t.family.id, t.level, t.info.name])).toEqual([
      ["wordsmith", 2, "Wordsmith Level 2"],
      ["zapathon", 1, "Zapathon Level 1"],
    ]);
  });

  it("leads with the tile the game was about, only when it's new", () => {
    const names = (ids: string[]) => revealTiles(ids, "get-good").map((t) => t.family.id);
    expect(names(["wordsmith-2", "challenger-2", "zapathon-1", "shuffler"])).toEqual([
      "get-good",
      "wordsmith",
      "challenger",
      "zapathon",
    ]);
    expect(names(["zapathon-1", "wordsmith-2"])).toEqual(["wordsmith", "zapathon"]);
  });

  it("shows nothing when there's nothing new", () => {
    expect(revealTiles([])).toEqual([]);
  });
});
