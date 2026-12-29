import { describe, expect, it } from "vitest";
import { JUMBLES, SOLVED, TILES, tileKeyframes } from "../../src/utils/logoShuffle";

const sorted = (layout: string) => [...layout].sort().join("");

describe("logo shuffle", () => {
  it("uses every tile once in each jumble", () => {
    for (const jumble of JUMBLES) expect(sorted(jumble)).toBe(sorted(SOLVED));
  });

  it("keeps every tile off its own square until the end", () => {
    for (const jumble of JUMBLES)
      for (const tile of TILES) expect(jumble.indexOf(tile)).not.toBe(SOLVED.indexOf(tile));
  });

  it("lands every tile at home, with its steps in order", () => {
    for (const tile of TILES)
      for (let first = 0; first < JUMBLES.length; first++) {
        const frames = tileKeyframes(tile, first);
        const offsets = frames.map((frame) => frame.offset as number);
        expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
        expect(offsets[0]).toBe(0);
        expect(offsets[offsets.length - 1]).toBe(1);
        expect(frames[frames.length - 1].transform).toBe("translate(0%, 0%)");
      }
  });
});
