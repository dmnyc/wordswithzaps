import { LETTER_VALUES, TILE_DISTRIBUTION } from "../engine/constants";

/**
 * Paper-like motion for the victory confetti. Pieces are fired hard, lose speed
 * to drag almost at once, then flutter down at their own steady speed.
 * Units are CSS pixels and seconds.
 */

export type ConfettiKind = "paper" | "ribbon" | "bolt" | "tile";

export interface ConfettiPiece {
  kind: ConfettiKind;
  /** Seconds after the start when the piece appears. */
  delay: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Share of its speed a piece loses to the air per second. */
  drag: number;
  /** Speed it settles at while falling. */
  fall: number;
  size: number;
  color: number;
  letter: string;
  angle: number;
  spin: number;
  flip: number;
  flipSpeed: number;
  sway: number;
  swaySpeed: number;
  phase: number;
}

/** Launch speed that carries a piece `distance` px up before it turns to fall. */
export function launchSpeed(distance: number, drag: number, fall: number): number {
  let v = drag * distance;
  for (let i = 0; i < 12; i++) v = drag * distance + fall * Math.log(1 + v / fall);
  return v;
}

export function stepPiece(p: ConfettiPiece, dt: number): void {
  const keep = Math.exp(-p.drag * dt);
  const slide = (1 - keep) / p.drag;
  p.x += p.vx * slide;
  p.y += p.fall * dt + (p.vy - p.fall) * slide;
  p.vx *= keep;
  p.vy = p.fall + (p.vy - p.fall) * keep;
  p.angle += p.spin * dt;
  p.flip += p.flipSpeed * dt;
  p.phase += p.swaySpeed * dt;
}

export const CONFETTI_COLORS = 6;

/** Tiles are drawn from the game's own bag. */
const LETTER_BAG = Object.keys(LETTER_VALUES)
  .filter((letter) => /^[A-Z]$/.test(letter))
  .map((letter) => letter.repeat(TILE_DISTRIBUTION[letter] ?? 0))
  .join("");

/** Every third tile is one of these, in turn, so each color always shows. */
const COLORED_LETTERS = "NBZ";

/** Everything after this has to be off screen or gone with the overlay's fade. */
const BURSTS = [
  { at: 0.1, share: 0.4 },
  { at: 1.1, share: 0.24 },
  { at: 2.3, share: 0.16 },
];

/** Two cannons in the bottom corners, three volleys, then a light shower. */
export function createConfetti(
  width: number,
  height: number,
  random: () => number = Math.random,
): ConfettiPiece[] {
  const between = (a: number, b: number) => a + (b - a) * random();
  const total = Math.round(Math.min(720, Math.max(340, 230 + width * 0.36)));
  const scale = width < 520 ? 0.85 : 1;
  const pieces: ConfettiPiece[] = [];

  let dealt = 0;
  const dealLetter = () => {
    const turn = dealt++;
    if (turn % 3 === 0) return COLORED_LETTERS[(turn / 3) % COLORED_LETTERS.length];
    return LETTER_BAG[Math.floor(random() * LETTER_BAG.length)];
  };

  const make = (kind: ConfettiKind): ConfettiPiece => {
    const heavy = kind === "tile" || kind === "bolt";
    return {
      kind,
      delay: 0,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      drag: heavy ? between(1.7, 2.1) : between(2.1, 2.9),
      fall: heavy ? between(190, 260) : between(110, 200),
      size: scale * (kind === "tile" ? between(30, 44) : kind === "bolt" ? between(24, 40) : between(11, 20)),
      color: Math.floor(random() * CONFETTI_COLORS),
      letter: kind === "tile" ? dealLetter() : "",
      angle: heavy ? between(-0.5, 0.5) : between(0, Math.PI * 2),
      spin: heavy ? between(-1.4, 1.4) : between(-4, 4),
      flip: between(0, Math.PI * 2),
      flipSpeed: heavy ? between(1.5, 3) : between(5, 11),
      sway: heavy ? between(2, 8) : between(8, 24),
      swaySpeed: between(1.5, 3.5),
      phase: between(0, Math.PI * 2),
    };
  };

  const pickKind = (): ConfettiKind => {
    const r = random();
    if (r < 0.08) return "tile";
    if (r < 0.2) return "bolt";
    if (r < 0.34) return "ribbon";
    return "paper";
  };

  for (const burst of BURSTS) {
    const count = Math.round(total * burst.share);
    for (let i = 0; i < count; i++) {
      const p = make(pickKind());
      const fromLeft = i % 2 === 0;
      p.delay = burst.at + random() * 0.12;
      p.x = fromLeft ? -10 : width + 10;
      p.y = height + 10;
      const reach = width * between(0.02, 0.78);
      p.vx = (fromLeft ? 1 : -1) * reach * p.drag;
      p.vy = -launchSpeed(height * between(0.4, 1.08), p.drag, p.fall);
      pieces.push(p);
    }
  }

  while (pieces.length < total) {
    const p = make(random() < 0.2 ? "ribbon" : "paper");
    p.delay = between(1.6, 4.6);
    p.x = width * random();
    p.y = -30;
    p.vy = p.fall;
    pieces.push(p);
  }
  return pieces;
}
