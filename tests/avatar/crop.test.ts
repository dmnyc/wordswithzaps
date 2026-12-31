import { expect, it } from "vitest";
import { centered, dragged, keepInside, sideOf } from "../../src/avatar/crop";
import { initialOf, styleFor, TILE_STYLE_IDS, valueOf } from "../../src/avatar/styles";

const wide = { width: 1200, height: 800 };

it("starts on the largest centered square", () => {
  const crop = centered(wide);
  expect(crop).toEqual({ cx: 600, cy: 400, zoom: 1 });
  expect(sideOf(crop, wide)).toBe(800);
});

it("moves with the finger and never shows an empty edge", () => {
  // 800 photo pixels over a 200px view: 4 to 1. Up and down there's no room.
  expect(dragged(centered(wide), 10, 50, 200, wide)).toEqual({ cx: 560, cy: 400, zoom: 1 });
  expect(dragged(centered(wide), -9999, 0, 200, wide).cx).toBe(800);
  // Zooming back out near a corner pulls the photo in again.
  expect(keepInside({ cx: 100, cy: 100, zoom: 1 }, wide)).toEqual({ cx: 400, cy: 400, zoom: 1 });
  expect(keepInside({ cx: 600, cy: 400, zoom: 99 }, wide).zoom).toBe(4);
});

it("puts the first letter on the tile", () => {
  expect(initialOf("  @lisa")).toBe("L");
  expect(initialOf("Élodie")).toBe("É");
  expect(valueOf("É")).toBe(valueOf("E"));
  expect(initialOf("🐙")).toBe("🐙");
  expect(valueOf("🐙")).toBeUndefined();
  expect(initialOf("ßeta")).toBe("ß");
  expect(initialOf("")).toBe("W");
  expect(TILE_STYLE_IDS).toContain(styleFor("f".repeat(64)));
  expect(TILE_STYLE_IDS).toContain(styleFor(""));
});
