/** The stacked logo is a 5×3 grid. "w" and "s" are the second W and S, "." is a gap. */
export const SOLVED = "WORDSwith..ZAPs";

/** Picked by hand, so the jumble never spells something it shouldn't. */
export const JUMBLES = [
  "hZ.OsPDwARtS.Wi",
  "RsWtDi.hSZOAPw.",
  "tDSPR.WOZhsi.Aw",
  "wASRZDOi.tPh.sW",
];

export const COLUMNS = 5;
/** Sizes in the logo's own drawing. */
const LOGO_WIDTH = 580;
const LOGO_HEIGHT = 344;
const TILE = 108;
const STEP = 117.882;

const FIRST_LOOK_MS = 250;
const SLIDE_MS = 340;
const REST_MS = 90;
const LAND_MS = 460;
const LAND_STAGGER_MS = 30;

const SLIDE_EASE = "cubic-bezier(0.45, 0, 0.2, 1)";
const LAND_EASE = "cubic-bezier(0.34, 1.36, 0.64, 1)";

export const TILES = [...SOLVED].filter((tile) => tile !== ".");

export const SHUFFLE_MS =
  FIRST_LOOK_MS +
  (JUMBLES.length - 1) * (SLIDE_MS + REST_MS) +
  (TILES.length - 1) * LAND_STAGGER_MS +
  LAND_MS;

const cell = (index: number) => ({ x: index % COLUMNS, y: Math.floor(index / COLUMNS) });

/** Where a tile sits in the logo, and which part of the drawing it shows. */
export function tileStyle(tile: string) {
  const { x, y } = cell(SOLVED.indexOf(tile));
  const left = x * STEP;
  const top = y * STEP;
  return {
    left: `${(left / LOGO_WIDTH) * 100}%`,
    top: `${(top / LOGO_HEIGHT) * 100}%`,
    width: `${(TILE / LOGO_WIDTH) * 100}%`,
    height: `${(TILE / LOGO_HEIGHT) * 100}%`,
    backgroundSize: `${(LOGO_WIDTH / TILE) * 100}% ${(LOGO_HEIGHT / TILE) * 100}%`,
    backgroundPosition: `${(left / (LOGO_WIDTH - TILE)) * 100}% ${(top / (LOGO_HEIGHT - TILE)) * 100}%`,
  };
}

/** From jumble to jumble, then home, one tile after another. */
export function tileKeyframes(tile: string, first = 0): Keyframe[] {
  const home = cell(SOLVED.indexOf(tile));
  const at = (layout: string) => {
    const { x, y } = cell(layout.indexOf(tile));
    const percent = (cells: number) => `${((cells * STEP) / TILE) * 100}%`;
    return `translate(${percent(x - home.x)}, ${percent(y - home.y)})`;
  };
  const frames: Keyframe[] = [];
  const add = (ms: number, transform: string, easing = "linear") =>
    frames.push({ offset: Math.min(1, ms / SHUFFLE_MS), transform, easing });

  let now = 0;
  let place = "";
  JUMBLES.forEach((_, i) => {
    const next = at(JUMBLES[(first + i) % JUMBLES.length]);
    if (i === 0) {
      add(0, next);
      now = FIRST_LOOK_MS;
    } else {
      add(now, place, SLIDE_EASE);
      add(now + SLIDE_MS, next);
      now += SLIDE_MS + REST_MS;
    }
    place = next;
  });
  now += TILES.indexOf(tile) * LAND_STAGGER_MS;
  add(now, place, LAND_EASE);
  add(now + LAND_MS, "translate(0%, 0%)");
  if (now + LAND_MS < SHUFFLE_MS) add(SHUFFLE_MS, "translate(0%, 0%)");
  return frames;
}
