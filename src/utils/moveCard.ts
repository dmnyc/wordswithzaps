/**
 * The image attached to a move post: the word as tiles, the points, the
 * score after the move, and the board with the new tiles lit. Drawn on a
 * canvas (1200×630, the usual social card shape) from game data only, so it
 * looks the same on every device. Your rack is never shown.
 */
import type { BoardTile } from "../types/game";
import { BOARD_SIZE, LETTER_VALUES, getMultiplier } from "../engine/constants";

export const MOVE_CARD_WIDTH = 1200;
export const MOVE_CARD_HEIGHT = 630;

export interface MoveCardData {
  word: string;
  points: number;
  /** The board after the move ("x,y" → letter or blank tile). */
  board: Record<string, string | BoardTile>;
  /** Where this move's tiles went. */
  placed: { x: number; y: number }[];
  playerName: string;
  opponentName: string;
  playerScore: number;
  opponentScore: number;
  bingo?: boolean;
  bonusWords?: string[];
}

const FONT = '"Space Grotesk", "IBM Plex Sans", system-ui, sans-serif';
const BG = "#121212";
const YELLOW = "#ffcc00";
const MUTED = "#8a8a8a";

/** Alt text for the image, for screen readers and the imeta tag. */
export function moveCardAlt(d: MoveCardData): string {
  return (
    `${d.playerName} played ${d.word} for ${d.points} point${d.points === 1 ? "" : "s"} ` +
    `in Words With Zaps. Score: ${d.playerName} ${d.playerScore}, ${d.opponentName} ${d.opponentScore}.`
  );
}

const tileAt = (board: MoveCardData["board"], x: number, y: number) => {
  const t = board[`${x},${y}`];
  if (!t) return null;
  return typeof t === "string" ? { letter: t, isBlank: false } : { letter: t.letter, isBlank: !!t.isBlank };
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fillGradient(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, from: string, to: string) {
  const g = ctx.createLinearGradient(x, y, x + s, y + s);
  g.addColorStop(0, from);
  g.addColorStop(1, to);
  ctx.fillStyle = g;
}

function bolt(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string) {
  const s = size / 24;
  ctx.save();
  ctx.translate(cx - 12 * s, cy - 12 * s);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(13, 2);
  ctx.lineTo(4, 14);
  ctx.lineTo(11, 14);
  ctx.lineTo(10, 22);
  ctx.lineTo(19, 10);
  ctx.lineTo(12, 10);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/** One tile: cream (or lit yellow for this move's tiles), letter and value. */
function drawTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  letter: string,
  opts: { isBlank?: boolean; lit?: boolean } = {},
) {
  const r = Math.max(2, size * 0.12);
  roundRect(ctx, x, y, size, size, r);
  if (opts.lit) fillGradient(ctx, x, y, size, "#ffdb33", "#e0b000");
  else if (opts.isBlank) fillGradient(ctx, x, y, size, "#fbf8ef", "#efe9d8");
  else fillGradient(ctx, x, y, size, "#f5f0e0", "#e8e0c8");
  ctx.fill();

  ctx.fillStyle = opts.isBlank && !opts.lit ? "#1f6f8b" : "#1a1a1a";
  ctx.font = `700 ${Math.round(size * 0.56)}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(letter.toUpperCase(), x + size * 0.46, y + size * 0.53);

  if (!opts.isBlank) {
    const value = LETTER_VALUES[letter.toUpperCase()] ?? 0;
    ctx.fillStyle = "#4a4a4a";
    ctx.font = `600 ${Math.max(7, Math.round(size * 0.22))}px ${FONT}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(String(value), x + size * 0.9, y + size * 0.9);
  } else if (!opts.lit) {
    // The blank tile's dashed ring.
    ctx.save();
    ctx.setLineDash([size * 0.08, size * 0.06]);
    ctx.strokeStyle = "rgba(31, 111, 139, 0.45)";
    ctx.lineWidth = Math.max(1, size * 0.035);
    roundRect(ctx, x + size * 0.11, y + size * 0.11, size * 0.78, size * 0.78, r * 0.7);
    ctx.stroke();
    ctx.restore();
  }
}

const SQUARE_COLORS: Record<string, [string, string, string]> = {
  DW: ["#5c3a3a", "#4a2e2e", "#d08a8a"],
  QL: ["#1a4a5c", "#143a48", "#7fc4dc"],
  DL: ["#3a4a5c", "#2e3e4a", "#9fb4c8"],
  ZAP: ["#4a3a10", "#3a2a08", YELLOW],
};

function drawBoard(ctx: CanvasRenderingContext2D, d: MoveCardData, x0: number, y0: number, size: number) {
  roundRect(ctx, x0 - 10, y0 - 10, size + 20, size + 20, 14);
  ctx.fillStyle = "#0b0b0b";
  ctx.fill();

  const gap = 2;
  const cell = (size - gap * (BOARD_SIZE - 1)) / BOARD_SIZE;
  const lit = new Set(d.placed.map((p) => `${p.x},${p.y}`));
  const center = Math.floor(BOARD_SIZE / 2);

  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      const cx = x0 + x * (cell + gap);
      const cy = y0 + y * (cell + gap);
      const tile = tileAt(d.board, x, y);
      if (tile) {
        drawTile(ctx, cx, cy, cell, tile.letter, { isBlank: tile.isBlank, lit: lit.has(`${x},${y}`) });
        continue;
      }
      const m = getMultiplier(x, y);
      const isCenter = x === center && y === center;
      roundRect(ctx, cx, cy, cell, cell, 3);
      if (isCenter) fillGradient(ctx, cx, cy, cell, "#f5c518", "#d4a912");
      else if (m && SQUARE_COLORS[m]) fillGradient(ctx, cx, cy, cell, SQUARE_COLORS[m][0], SQUARE_COLORS[m][1]);
      else ctx.fillStyle = "#1e1e1e";
      ctx.fill();
      if (isCenter) {
        bolt(ctx, cx + cell / 2, cy + cell / 2, cell * 0.6, "#1a1a1a");
      } else if (m === "ZAP") {
        bolt(ctx, cx + cell / 2, cy + cell / 2, cell * 0.55, YELLOW);
      } else if (m) {
        ctx.fillStyle = SQUARE_COLORS[m]?.[2] ?? MUTED;
        ctx.font = `700 ${Math.round(cell * 0.3)}px ${FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(m, cx + cell / 2, cy + cell / 2 + 1);
      }
    }
  }
}

/**
 * The played word's tiles, read off the board along the line of the move,
 * so a blank shows as a blank. Falls back to the plain letters.
 */
export function wordTiles(d: MoveCardData): { letter: string; isBlank: boolean }[] {
  const plain = Array.from(d.word.toUpperCase()).map((letter) => ({ letter, isBlank: false }));
  if (d.placed.length === 0) return plain;
  const run = (dx: number, dy: number) => {
    let { x, y } = d.placed[0];
    while (tileAt(d.board, x - dx, y - dy)) {
      x -= dx;
      y -= dy;
    }
    const out: { letter: string; isBlank: boolean }[] = [];
    for (let t = tileAt(d.board, x, y); t; t = tileAt(d.board, x, y)) {
      out.push({ letter: t.letter.toUpperCase(), isBlank: t.isBlank });
      x += dx;
      y += dy;
    }
    return out;
  };
  const target = d.word.toUpperCase();
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
  ]) {
    const tiles = run(dx, dy);
    if (tiles.map((t) => t.letter).join("") === target) return tiles;
  }
  return plain;
}

/** Shorten a name with an ellipsis until it fits. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && ctx.measureText(chars.join("") + "…").width > max) chars.pop();
  return chars.join("") + "…";
}

/** Draw the whole card. `logo` is the compact WWZ tile logo. */
export function drawMoveCard(
  ctx: CanvasRenderingContext2D,
  d: MoveCardData,
  logo?: HTMLImageElement | null,
) {
  const W = MOVE_CARD_WIDTH;
  const H = MOVE_CARD_HEIGHT;
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  // Board, left.
  const boardSize = 540;
  const by = (H - boardSize) / 2;
  drawBoard(ctx, d, 45, by, boardSize);

  // Right column.
  const rx = 655;
  const rw = W - rx - 50;

  // Wordmark.
  const markY = 52;
  let textX = rx;
  if (logo && logo.naturalWidth > 0) {
    // WWZ tiles, then the name beside them.
    const lw = (40 * logo.naturalWidth) / logo.naturalHeight;
    ctx.drawImage(logo, rx, markY, lw, 40);
    textX = rx + lw + 16;
  }
  ctx.fillStyle = "#f5f5f5";
  ctx.font = `700 26px ${FONT}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("Words With Zaps", textX, markY + 21);
  ctx.textAlign = "left";

  // "PLAYED", then the word as tiles.
  ctx.fillStyle = MUTED;
  ctx.font = `600 18px ${FONT}`;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(`${fit(ctx, d.playerName.toUpperCase(), rw - 90)} PLAYED`, rx, 158);

  const letters = wordTiles(d);
  const gap = 8;
  const tile = Math.min(76, (rw - gap * (letters.length - 1)) / letters.length);
  letters.forEach((t, i) => {
    drawTile(ctx, rx + i * (tile + gap), 176, tile, t.letter, { isBlank: t.isBlank });
  });

  // Points.
  const pointsY = 176 + tile + 108;
  ctx.fillStyle = YELLOW;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = `700 104px ${FONT}`;
  const pts = `+${d.points.toLocaleString()}`;
  ctx.fillText(pts, rx - 4, pointsY);
  const ptsW = ctx.measureText(pts).width;
  ctx.font = `600 30px ${FONT}`;
  ctx.fillText(d.points === 1 ? "point" : "points", rx + ptsW + 12, pointsY);

  // Bonuses.
  const chips = [
    d.bingo ? "All 7 tiles" : null,
    ...(d.bonusWords ?? []).map((w) => `Bonus word ${w.toUpperCase()}`),
  ].filter((c): c is string => Boolean(c));
  let chipX = rx;
  const chipY = pointsY + 26;
  ctx.font = `700 17px ${FONT}`;
  for (const chip of chips) {
    const w = ctx.measureText(chip).width + 26;
    if (chipX + w > rx + rw) break;
    roundRect(ctx, chipX, chipY, w, 32, 8);
    ctx.fillStyle = "rgba(255, 204, 0, 0.14)";
    ctx.fill();
    ctx.fillStyle = YELLOW;
    ctx.textBaseline = "middle";
    ctx.fillText(chip, chipX + 13, chipY + 17);
    chipX += w + 8;
  }

  // Score after the move.
  const scoreY = H - 92;
  ctx.textBaseline = "alphabetic";
  const half = (rw - 16) / 2;
  const sides: [string, number, boolean][] = [
    [d.playerName, d.playerScore, d.playerScore >= d.opponentScore],
    [d.opponentName, d.opponentScore, d.opponentScore > d.playerScore],
  ];
  sides.forEach(([name, score, leads], i) => {
    const x = rx + i * (half + 16);
    roundRect(ctx, x, scoreY - 44, half, 62, 10);
    ctx.fillStyle = leads ? "rgba(255, 204, 0, 0.1)" : "rgba(255, 255, 255, 0.05)";
    ctx.fill();
    ctx.font = `700 30px ${FONT}`;
    const scoreText = score.toLocaleString();
    const scoreW = ctx.measureText(scoreText).width;
    ctx.fillStyle = leads ? YELLOW : "#f5f5f5";
    ctx.textAlign = "right";
    ctx.fillText(scoreText, x + half - 14, scoreY - 2);
    ctx.textAlign = "left";
    ctx.font = `600 18px ${FONT}`;
    ctx.fillStyle = "#cfcfcf";
    ctx.fillText(fit(ctx, name, half - scoreW - 40), x + 14, scoreY - 6);
  });

  ctx.fillStyle = MUTED;
  ctx.font = `500 16px ${FONT}`;
  ctx.textAlign = "left";
  ctx.fillText("wordswithzaps.top · #WordsWithZaps", rx, H - 30);
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Render the card to a PNG. Waits for the app font so the text matches. */
export async function renderMoveCard(d: MoveCardData): Promise<Blob> {
  try {
    await Promise.all([
      document.fonts.load(`700 40px "Space Grotesk"`),
      document.fonts.load(`600 20px "Space Grotesk"`),
    ]);
  } catch {
    // Falls back to the system font.
  }
  const logo = await loadImage("/assets/wwz_logo_abbr_horiz.png");
  const canvas = document.createElement("canvas");
  canvas.width = MOVE_CARD_WIDTH;
  canvas.height = MOVE_CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not available");
  drawMoveCard(ctx, d, logo);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not draw the move image"))), "image/png"),
  );
}
