import { describe, expect, it } from "vitest";
import { CONFETTI_SHOWS, createConfetti, launchSpeed, stepPiece } from "../../src/effects/confettiPhysics";

function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

/** Pieces on screen at a given second, stepped at 60 frames a second. */
function onScreen(width: number, height: number, at: number, fps = 60) {
  const pieces = createConfetti(width, height, "victory", seeded(7));
  for (let t = 0; t < at; t += 1 / fps) {
    for (const p of pieces) if (t >= p.delay) stepPiece(p, 1 / fps);
  }
  return pieces.filter(
    (p) => at >= p.delay && p.x > 0 && p.x < width && p.y > 0 && p.y < height,
  );
}

describe("victory confetti", () => {
  it("launches a piece to the height it was aimed at", () => {
    const [piece] = createConfetti(1200, 800, "victory", seeded(1));
    piece.y = 0;
    piece.vy = -launchSpeed(600, piece.drag, piece.fall);
    let top = 0;
    for (let i = 0; i < 1200; i++) {
      stepPiece(piece, 1 / 240);
      top = Math.min(top, piece.y);
    }
    expect(top).toBeLessThan(-590);
    expect(top).toBeGreaterThan(-610);
  });

  it.each([
    [390, 844],
    [1440, 900],
  ])("keeps a %ix%i screen busy, top and bottom", (width, height) => {
    for (const at of [0.7, 2, 3.5, 5]) {
      const seen = onScreen(width, height, at);
      expect(seen.length).toBeGreaterThan(50);
      expect(seen.filter((p) => p.y > height / 2).length).toBeGreaterThan(10);
      expect(seen.filter((p) => p.y < height / 2).length).toBeGreaterThan(10);
    }
  });

  it("always includes the colored letters", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const letters = createConfetti(390, 844, "victory", seeded(seed))
        .filter((p) => p.kind === "tile")
        .map((p) => p.letter);
      expect(letters.every((letter) => /^[A-Z]$/.test(letter))).toBe(true);
      expect(letters).toEqual(expect.arrayContaining(["N", "B", "Z"]));
    }
  });

  it("keeps Zapathon gold, with Z the only letter", () => {
    const pieces = createConfetti(390, 844, "zapathon", seeded(5));
    const tiles = pieces.filter((p) => p.kind === "tile");
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.every((p) => p.letter === "Z")).toBe(true);
    expect(pieces.every((p) => CONFETTI_SHOWS.zapathon.colors.includes(p.color))).toBe(true);
    // It has to be under way well inside its two and a half seconds.
    expect(Math.max(...pieces.map((p) => p.delay))).toBeLessThan(0.5);
  });

  it("moves the same on slow and fast displays", () => {
    const slow = createConfetti(800, 800, "victory", seeded(3))[0];
    const fast = { ...slow };
    for (let i = 0; i < 30; i++) stepPiece(slow, 1 / 30);
    for (let i = 0; i < 120; i++) stepPiece(fast, 1 / 120);
    expect(slow.x).toBeCloseTo(fast.x, 3);
    expect(slow.y).toBeCloseTo(fast.y, 3);
  });
});
