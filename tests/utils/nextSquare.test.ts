import { describe, expect, it } from "vitest";
import { BOARD_SIZE } from "../../src/engine/constants";
import { nextSquare } from "../../src/utils/nextSquare";

const at = (...coords: [number, number][]) => coords.map(([x, y]) => ({ letter: "A", x, y }));

describe("nextSquare", () => {
  it("waits for two tiles", () => {
    expect(nextSquare({}, [])).toBeNull();
    expect(nextSquare({}, at([7, 7]))).toBeNull();
  });

  it("continues across and down, whatever order the tiles went down in", () => {
    expect(nextSquare({}, at([5, 7], [6, 7]))).toBe("7,7");
    expect(nextSquare({}, at([7, 6], [7, 5]))).toBe("7,7");
    expect(nextSquare({}, at([5, 7], [6, 7], [7, 7]))).toBe("8,7");
  });

  it("skips tiles already on the board", () => {
    expect(nextSquare({ "6,7": "O", "8,7": { letter: "D" }, "9,7": "S" }, at([5, 7], [7, 7]))).toBe("10,7");
  });

  it("fills a gap first", () => {
    expect(nextSquare({}, at([4, 7], [6, 7]))).toBe("5,7");
  });

  it("has none for tiles out of line or at the edge", () => {
    expect(nextSquare({}, at([4, 7], [5, 8]))).toBeNull();
    expect(nextSquare({}, at([4, 7], [5, 7], [5, 8]))).toBeNull();
    const end = BOARD_SIZE - 1;
    expect(nextSquare({}, at([end - 1, 3], [end, 3]))).toBeNull();
    expect(nextSquare({}, at([3, end - 1], [3, end]))).toBeNull();
  });
});
