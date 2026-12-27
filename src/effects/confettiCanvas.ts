import { LETTER_VALUES } from "../engine/constants";
import {
  createConfetti,
  stepPiece,
  type ConfettiPiece,
  type ConfettiShowName,
} from "./confettiPhysics";

/** Front and back of each paper color, so a piece glints as it turns over. */
const PAPER: ReadonlyArray<readonly [string, string]> = [
  ["#ffcc00", "#b88a00"],
  ["#ffe066", "#d1a800"],
  ["#ff9f1a", "#b86a00"],
  ["#ffffff", "#c9c4b4"],
  ["#a855f7", "#6b2bb0"],
  ["#4ecdc4", "#2b8a84"],
  ["#fff3b0", "#d9b92e"],
];

interface TileColors {
  face: readonly [string, string];
  /** The tile's edge, from the back up to just under the face. */
  edge: readonly [string, string];
  letter: string;
  points: string;
}

const IVORY: TileColors = {
  face: ["#fbf7ea", "#e8e0c8"],
  edge: ["#8d8166", "#c4b897"],
  letter: "#1a1a1a",
  points: "#4a4a4a",
};

/** Same purple, orange and yellow as the game's own tiles. */
const COLORED: Record<string, TileColors> = {
  N: { face: ["#9a70fa", "#774fd4"], edge: ["#3f2683", "#5e3bb0"], letter: "#fff", points: "#fff" },
  B: { face: ["#ffa336", "#d57e16"], edge: ["#7d4506", "#ae640d"], letter: "#fff", points: "#fff" },
  Z: { face: ["#ffd93b", "#e0b315"], edge: ["#7f6203", "#b38c0a"], letter: "#1a1a1a", points: "#4a3a00" },
};

const TILE_PX = 96;
const TILE_CORNER = 11;
/** Thickness as a share of the tile's width. */
const TILE_DEPTH = 0.24;

interface TileSprites {
  face: HTMLCanvasElement;
  /** Edge slices, back to front. Stacked, they give the tile its thickness. */
  edges: HTMLCanvasElement[];
}

function tileCanvas(paint: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = TILE_PX;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.beginPath();
    ctx.roundRect(0, 0, TILE_PX, TILE_PX, TILE_CORNER);
    ctx.clip();
    paint(ctx);
  }
  return canvas;
}

function makeTile(letter: string): TileSprites {
  const colors = COLORED[letter] ?? IVORY;
  const face = tileCanvas((ctx) => {
    const fill = ctx.createLinearGradient(0, 0, TILE_PX, TILE_PX);
    fill.addColorStop(0, colors.face[0]);
    fill.addColorStop(1, colors.face[1]);
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, TILE_PX, TILE_PX);

    // Beveled rim: light catches the top left, the bottom right falls away.
    const rim = ctx.createLinearGradient(0, 0, TILE_PX, TILE_PX);
    rim.addColorStop(0, "rgba(255, 255, 255, 0.85)");
    rim.addColorStop(0.45, "rgba(255, 255, 255, 0.15)");
    rim.addColorStop(0.55, "rgba(0, 0, 0, 0.05)");
    rim.addColorStop(1, "rgba(0, 0, 0, 0.32)");
    ctx.strokeStyle = rim;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.roundRect(0, 0, TILE_PX, TILE_PX, TILE_CORNER);
    ctx.stroke();

    const font = '"Helvetica Neue", Helvetica, Arial, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = colors.letter;
    ctx.font = `700 56px ${font}`;
    ctx.fillText(letter, TILE_PX / 2, TILE_PX / 2 + 1);
    ctx.fillStyle = colors.points;
    ctx.font = `700 21px ${font}`;
    ctx.textAlign = "right";
    ctx.fillText(String(LETTER_VALUES[letter]), TILE_PX - 9, TILE_PX - 17);
  });
  const edges = colors.edge.map((color) =>
    tileCanvas((ctx) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, TILE_PX, TILE_PX);
    }),
  );
  return { face, edges };
}

const tileCache = new Map<string, TileSprites>();

function tileFor(letter: string): TileSprites {
  let tile = tileCache.get(letter);
  if (!tile) {
    tile = makeTile(letter);
    tileCache.set(letter, tile);
  }
  return tile;
}

/** Draws a thick tile tilted in 3D. It rocks but never turns its back. */
function drawTile(ctx: CanvasRenderingContext2D, p: ConfettiPiece) {
  const { face, edges } = tileFor(p.letter);
  const s = p.size;
  const pitch = 0.62 * Math.sin(p.flip);
  const yaw = 0.62 * Math.cos(p.flip * 0.73 + p.phase * 0.2);
  // Which way the edge shows, on screen, for a tile leaning like this.
  const depthX = -Math.sin(yaw) * s * TILE_DEPTH;
  const depthY = Math.sin(pitch) * Math.cos(yaw) * s * TILE_DEPTH;

  ctx.transform(Math.cos(yaw), Math.sin(pitch) * Math.sin(yaw), 0, Math.cos(pitch), 0, 0);
  // Slices are placed in the leaned space, so undo the lean for their offset.
  const stepX = depthX / Math.cos(yaw);
  const stepY = (depthY - Math.sin(pitch) * Math.sin(yaw) * stepX) / Math.cos(pitch);
  const slices = Math.max(2, Math.ceil(Math.hypot(depthX, depthY) * 1.5));
  for (let i = slices; i > 0; i--) {
    const back = i / slices;
    ctx.drawImage(edges[back > 0.5 ? 0 : 1], -s / 2 + stepX * back, -s / 2 + stepY * back, s, s);
  }
  ctx.drawImage(face, -s / 2, -s / 2, s, s);
}

function drawPiece(ctx: CanvasRenderingContext2D, p: ConfettiPiece) {
  const turn = Math.cos(p.flip);
  const [front, back] = PAPER[p.color];
  ctx.save();
  ctx.translate(p.x + Math.sin(p.phase) * p.sway, p.y);
  ctx.rotate(p.angle);
  const s = p.size;
  if (p.kind === "tile") {
    drawTile(ctx, p);
  } else if (p.kind === "bolt") {
    ctx.scale(0.65 + 0.35 * turn, 1);
    ctx.fillStyle = "#ffcc00";
    ctx.beginPath();
    ctx.moveTo(s * 0.12, -s * 0.5);
    ctx.lineTo(-s * 0.34, s * 0.08);
    ctx.lineTo(-s * 0.04, s * 0.08);
    ctx.lineTo(-s * 0.12, s * 0.5);
    ctx.lineTo(s * 0.34, -s * 0.1);
    ctx.lineTo(s * 0.04, -s * 0.1);
    ctx.closePath();
    ctx.fill();
  } else if (p.kind === "ribbon") {
    ctx.strokeStyle = turn > 0 ? front : back;
    ctx.lineWidth = s * 0.3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i <= 12; i++) {
      const x = Math.sin(p.flip * 0.6 + i * 0.75) * s * 0.4;
      const y = (i / 12 - 0.5) * s * 3;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else {
    ctx.scale(1, turn);
    ctx.fillStyle = turn > 0 ? front : back;
    ctx.fillRect(-s / 2, -s * 0.32, s, s * 0.64);
  }
  ctx.restore();
}

/** Plays a confetti show on a canvas. Returns a function that stops it. */
export function playConfetti(canvas: HTMLCanvasElement, show: ConfettiShowName): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};

  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  let width = 0;
  let height = 0;
  const fit = () => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  };
  fit();
  window.addEventListener("resize", fit);

  let pieces = createConfetti(width, height, show);
  let elapsed = 0;
  let last: number | null = null;
  let frame = 0;

  const tick = (now: number) => {
    // A stalled tab picks up where it was instead of jumping ahead.
    const dt = last === null ? 0 : Math.min((now - last) / 1000, 0.05);
    last = now;
    elapsed += dt;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    pieces = pieces.filter((p) => p.vy < 0 || p.y < height + 60);
    for (const p of pieces) {
      if (elapsed < p.delay) continue;
      stepPiece(p, dt);
      drawPiece(ctx, p);
    }
    if (pieces.length > 0) frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", fit);
  };
}
