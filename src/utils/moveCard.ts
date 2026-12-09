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

/**
 * 2.0 bonus-word colors, from the prize tile families: Orange Pilled for
 * Bitcoin words, Purple Pilled for Nostr words. Drawn in the bonus-word metal
 * (fillBonusMetal), not the prize tiles' own anodized recipe.
 */
const BONUS_STYLE = {
  bitcoin: { base: "#f7931a", chip: "rgba(247, 147, 26, 0.16)", label: "#ffb347" },
  nostr: { base: "#8a5cf6", chip: "rgba(138, 92, 246, 0.2)", label: "#c39bff" },
} as const;
type BonusKind = keyof typeof BONUS_STYLE;

// The Nostr ostrich ("nostrich") by SovrynMatt, released by its author as free
// to use: https://github.com/SovrynMatt/Nostr-Website-Button-Design
// Path data via the copy in Primal web's qr_nostrich.svg. viewBox "17.5 16 33 36".
const OSTRICH_PATH =
  "M42.869 27.8014C43.0326 27.8695 43.1934 27.915 43.3311 27.915C43.4443 27.915 43.5418 27.885 43.656 27.85C43.8176 27.8004 44.0126 27.7405 44.3325 27.7405C44.686 27.7405 44.8679 27.7616 45.0551 27.7833C45.2538 27.8063 45.4584 27.83 45.8801 27.83C47.8829 27.3825 47.974 25.6819 47.974 25.6819C47.974 24.1357 47.5193 23.7328 46.994 23.2674C46.8974 23.1818 46.7984 23.0941 46.6995 22.9968C45.425 22.1017 44.6056 21.2962 44.3325 20.3116C43.8952 18.7349 44.3325 18.074 44.5146 17.8055C44.5406 17.7672 44.5666 17.7233 44.5945 17.6764C44.7617 17.3945 44.9958 17 45.6981 17C46.238 17 46.6989 17.3498 47.0807 17.6397C47.2782 17.7896 47.4546 17.9235 47.6098 17.9845C47.7915 18.056 48.1473 18.1417 48.515 18.2303C49.0685 18.3637 49.6489 18.5035 49.7036 18.6111C49.7578 18.6643 49.6831 18.7492 49.6137 18.8281C49.5664 18.8819 49.5216 18.9328 49.5216 18.9691C49.5216 19.0062 49.5528 19.0586 49.5894 19.12C49.6412 19.2069 49.7036 19.3117 49.7036 19.4166C49.7036 19.5353 48.8236 19.4966 48.2037 19.4694C47.8885 19.4555 47.6405 19.4446 47.6098 19.4589C47.5901 19.4681 47.5191 19.4755 47.418 19.486C47.0529 19.5241 46.2959 19.6031 46.1532 19.9536C46.0622 20.4012 46.3353 20.6697 46.4264 20.7592C46.4438 20.7764 46.5084 20.8233 46.6077 20.8955C47.0253 21.1992 48.0578 21.9501 48.7933 22.8178C49.6284 23.803 49.6208 24.713 49.6139 25.5476C49.6132 25.6228 49.6126 25.6974 49.6126 25.7714C49.6126 26.6664 49.0664 27.651 48.5202 28.4565C47.974 29.262 47.0636 30.2466 45.8801 30.7836C44.8787 31.2311 44.9698 31.6786 44.9698 31.6786V32.8422L44.9661 32.8436C44.8733 35.0832 43.0354 36.8699 38.7794 36.8699C38.7488 36.8699 38.7184 36.8697 38.688 36.8694L38.6883 36.8699L38.6498 36.8689C38.5919 36.8679 38.5343 36.8664 38.4771 36.8643L38.0916 36.854C37.9254 36.9079 37.7739 36.9959 37.6869 37.1384C37.4138 37.5859 36.7766 37.9439 36.7766 37.9439C36.7766 37.9439 36.5035 38.0334 36.3214 38.2124C36.1393 38.3914 35.6841 39.1075 35.7752 39.197C35.8662 39.2865 39.0525 38.2124 39.0525 38.2124C39.0525 38.2124 41.3284 37.4069 42.0566 37.4069C42.082 37.4069 42.1096 37.4061 42.1393 37.4053C42.4295 37.3972 42.9098 37.3839 43.2401 38.0334C43.5132 38.4809 44.3325 39.6445 44.3325 39.6445C44.3325 39.6445 44.8787 40.3605 44.6056 40.629C44.4236 40.7185 43.7863 40.45 43.5132 40.1815C43.4222 40.092 43.3311 39.9727 43.2401 39.8533C43.058 39.6147 42.876 39.376 42.6939 39.376C42.6114 39.4165 42.641 39.5855 42.6727 39.7666C42.7109 39.9855 42.7523 40.2221 42.6028 40.271C42.5937 40.271 42.5837 40.2719 42.5727 40.2729C42.4736 40.2818 42.2933 40.2979 41.9656 39.734C41.8746 39.555 41.8746 39.3984 41.8746 39.2753C41.8746 39.1522 41.8746 39.0627 41.7835 39.018C41.5104 38.8837 40.1449 39.2865 40.1449 39.2865C40.1449 39.2865 36.1393 40.5395 35.9572 40.629C35.9277 40.6435 35.8803 40.6755 35.819 40.7167C35.5019 40.93 34.8139 41.3928 34.3186 40.9871C33.7997 40.5619 33.9381 39.8944 34.0313 39.445C34.0362 39.4214 34.0409 39.3983 34.0455 39.376C34.1365 38.9285 34.7738 37.7649 34.7738 37.7649V37.4399L33.1351 38.0334C33.1351 38.0334 30.313 40.092 30.222 40.271C30.1942 40.3257 30.1664 40.4053 30.1335 40.4997C30.0584 40.7148 29.9566 41.0068 29.7668 41.2556C29.4937 41.6136 28.6744 41.7926 28.6744 41.7926L24.7598 46.8943C24.7598 46.8943 24.1226 47.9684 23.9405 48.2369C23.7584 48.5054 23.0302 49.1319 23.0302 49.1319C23.0302 49.1319 22.3929 49.848 22.0288 50.6535C22.0288 50.6535 21.6646 51.3695 21.4826 50.743C21.3005 49.848 21.6646 49.0424 21.8467 48.6844C21.9257 48.5291 22.0389 48.4075 22.1344 48.3049C22.259 48.1711 22.3534 48.0697 22.3019 47.9684C22.2171 47.885 22.0927 47.957 21.9657 48.0305C21.82 48.1149 21.6708 48.2013 21.5736 48.0579C21.5515 48.0252 21.3915 47.6104 22.0288 47.0131C22.0288 47.0131 22.3019 46.6258 23.3033 46.4468C23.8495 46.2678 24.1226 45.7308 24.1226 45.7308C24.1226 45.7308 27.3999 41.2556 27.4909 41.0766C27.5202 41.019 27.5307 40.9058 27.5435 40.7668C27.5705 40.4738 27.6081 40.0663 27.8551 39.8235C28.1869 39.4972 28.5672 39.4088 28.8194 39.3502C28.9131 39.3284 28.9892 39.3107 29.0385 39.2865C29.2206 39.197 31.3144 37.3174 31.3144 37.3174L31.9517 36.5119L31.8715 36.2359C31.3284 36.1399 30.8572 36.0475 30.5861 35.9748C29.5853 35.7065 28.039 35.2593 26.8558 34.3654C26.4908 34.3404 25.958 34.3596 25.3061 34.5427C25.3061 34.5427 24.1226 34.7218 23.0302 35.5273C23.0293 35.5279 23.0277 35.5293 23.0252 35.5315C22.9794 35.5716 22.6614 35.8493 22.575 35.1693C22.575 35.1387 22.5723 35.1056 22.5693 35.0675C22.5545 34.8829 22.5306 34.5842 22.7571 33.9162C22.7571 33.8266 22.6968 33.6173 21.9377 34.3637C21.8569 34.4432 21.7801 34.5384 21.7039 34.6331C21.5225 34.8581 21.3437 35.0799 21.1184 35.0798C21.0274 35.0797 20.7543 34.9903 20.7543 34.3638C20.7543 34.0165 20.8941 33.6692 21.0033 33.3981C21.0911 33.1801 21.159 33.0115 21.1184 32.9317C21.0748 32.8459 20.7599 32.986 20.4234 33.1356C20.0573 33.2984 19.6657 33.4725 19.5708 33.3792C19.4798 33.2896 19.2977 32.7527 20.3901 31.2311C20.6632 30.8731 21.5736 29.799 23.0302 29.62C24.2932 29.4648 24.5295 29.646 24.748 29.8137C24.7815 29.8394 24.8146 29.8647 24.8509 29.8885C24.9627 29.9618 25.1354 29.9751 25.3006 29.9653C25.2624 29.8752 25.0407 29.3364 25.124 29.1725C25.1772 29.0679 25.417 29.0856 25.8615 29.1183C26.1775 29.1416 26.5972 29.1725 27.1268 29.1725C28.4013 29.1725 29.5847 28.6355 29.5847 28.6355L33.2257 26.9309C34.373 26.3189 35.8516 25.9504 37.4654 25.9504C39.7432 25.9504 41.7115 26.6845 42.869 27.8014Z";

const NOSTR_WORDS = new Set(["NOSTR", "NYM", "NYMS", "PUBKEY", "PUBKEYS", "RELAY", "RELAYS", "ZAP", "ZAPS"]);
export const bonusKind = (word: string): BonusKind =>
  NOSTR_WORDS.has(word.toUpperCase()) ? "nostr" : "bitcoin";

/** Where a bonus word lies on the board, in cells (inclusive). */
export interface BonusRun {
  kind: BonusKind;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Board cells that belong to a bonus word this move formed, with the word they're part of. */
export function bonusCells(d: MoveCardData): Map<string, BonusRun> {
  const cells = new Map<string, BonusRun>();
  const wanted = new Set((d.bonusWords ?? []).map((w) => w.toUpperCase()));
  if (!wanted.size) return cells;
  for (const p of d.placed) {
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
    ]) {
      let x = p.x;
      let y = p.y;
      while (tileAt(d.board, x - dx, y - dy)) {
        x -= dx;
        y -= dy;
      }
      const run: string[] = [];
      const x0 = x;
      const y0 = y;
      let word = "";
      for (let t = tileAt(d.board, x, y); t; t = tileAt(d.board, x, y)) {
        run.push(`${x},${y}`);
        word += t.letter.toUpperCase();
        x += dx;
        y += dy;
      }
      if (run.length > 1 && wanted.has(word)) {
        const info: BonusRun = { kind: bonusKind(word), x0, y0, x1: x - dx, y1: y - dy };
        run.forEach((c) => {
          if (!cells.has(c)) cells.set(c, info);
        });
      }
    }
  }
  return cells;
}

const FONT = '"Space Grotesk", "IBM Plex Sans", system-ui, sans-serif';
/** The real tiles' face (Tile.css): bold Helvetica Neue, then Helvetica, then Arial. */
const TILE_FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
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

/** CSS color-mix(in srgb, color p%, other) for #rrggbb colors. */
function mix(color: string, p: number, other: "white" | "black"): string {
  const t = other === "white" ? 255 : 0;
  const c = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return `rgb(${c.map((v) => Math.round(v * p + t * (1 - p))).join(", ")})`;
}

/** A rectangle a light falls across, in canvas pixels. */
interface LightFrame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A CSS-style linear gradient at `deg` (0 = up, 90 = right) across a frame. */
function cssGradient(ctx: CanvasRenderingContext2D, f: LightFrame, deg: number): CanvasGradient {
  const a = (deg * Math.PI) / 180;
  const vx = Math.sin(a);
  const vy = -Math.cos(a);
  const half = (Math.abs(f.w * vx) + Math.abs(f.h * vy)) / 2;
  const cx = f.x + f.w / 2;
  const cy = f.y + f.h / 2;
  return ctx.createLinearGradient(cx - vx * half, cy - vy * half, cx + vx * half, cy + vy * half);
}

/**
 * Bonus-word metal (docs/STYLE_GUIDE.md, Materials): a banded diagonal in one
 * color, lighter and brighter than the prize tiles' anodized level, with a
 * sheen and a top highlight. Used only for Bitcoin and Nostr bonus-word tiles. Connected tiles share one light source: `light` is the
 * whole word, so the bands and sheen run across it and each tile shows its
 * own slice, rather than every tile restarting the same highlight.
 */
function fillBonusMetal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  r: number,
  base: string,
  light: LightFrame = { x, y, w: s, h: s },
) {
  const g = cssGradient(ctx, light, 145);
  // Two bright bands with a short, shallow dip between them, so the middle
  // stays clean instead of going muddy.
  g.addColorStop(0, mix(base, 0.6, "white"));
  g.addColorStop(0.24, base);
  g.addColorStop(0.46, mix(base, 0.78, "black"));
  g.addColorStop(0.68, mix(base, 0.62, "white"));
  g.addColorStop(0.86, base);
  g.addColorStop(1, mix(base, 0.6, "black"));
  roundRect(ctx, x, y, s, s, r);
  ctx.fillStyle = g;
  ctx.fill();

  ctx.save();
  roundRect(ctx, x, y, s, s, r);
  ctx.clip();
  // The light streak (115deg), soft-light like the sheet's ::after.
  const sheen = cssGradient(ctx, light, 115);
  sheen.addColorStop(0.3, "rgba(255, 255, 255, 0)");
  sheen.addColorStop(0.45, "rgba(255, 255, 255, 0.4)");
  sheen.addColorStop(0.58, "rgba(255, 255, 255, 0)");
  ctx.globalCompositeOperation = "soft-light";
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, s, s);
  ctx.globalCompositeOperation = "source-over";
  // Inset top highlight.
  ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
  ctx.fillRect(x, y, s, Math.max(1, s * 0.03));
  ctx.restore();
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
  opts: { isBlank?: boolean; lit?: boolean; bonus?: BonusKind; light?: LightFrame } = {},
) {
  const r = Math.max(2, size * 0.12);
  const bonus = opts.bonus ? BONUS_STYLE[opts.bonus] : null;
  if (bonus) {
    fillBonusMetal(ctx, x, y, size, r, bonus.base, opts.light);
  } else {
    roundRect(ctx, x, y, size, size, r);
    if (opts.lit) fillGradient(ctx, x, y, size, "#ffdb33", "#e0b000");
    else if (opts.isBlank) fillGradient(ctx, x, y, size, "#fbf8ef", "#efe9d8");
    else fillGradient(ctx, x, y, size, "#f5f0e0", "#e8e0c8");
    ctx.fill();
  }

  // White symbols with a small drop shadow on metal, as on the prize tiles.
  ctx.save();
  if (bonus) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.3)";
    ctx.shadowOffsetY = Math.max(1, size * 0.02);
    ctx.shadowBlur = Math.max(1, size * 0.02);
  }
  ctx.fillStyle = bonus ? "#ffffff" : opts.isBlank && !opts.lit ? "#1f6f8b" : "#1a1a1a";
  // Sized and placed like Tile.css: 20px letter centered on a 36px tile.
  ctx.font = `700 ${Math.round(size * 0.556)}px ${TILE_FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(letter.toUpperCase(), x + size / 2, y + size * 0.52);

  if (!opts.isBlank) {
    const value = LETTER_VALUES[letter.toUpperCase()] ?? 0;
    ctx.fillStyle = bonus ? "rgba(255, 255, 255, 0.85)" : "#4a4a4a";
    // 9px value, 3px from the right and 2px from the bottom of a 36px tile.
    ctx.font = `700 ${Math.max(7, Math.round(size * 0.25))}px ${TILE_FONT}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(String(value), x + size * (1 - 3 / 36), y + size * (1 - 4 / 36));
  } else if (!opts.lit || bonus) {
    // The blank tile's dashed ring (white on a bonus word).
    ctx.save();
    ctx.setLineDash([size * 0.08, size * 0.06]);
    ctx.strokeStyle = bonus ? "#ffffff" : "rgba(31, 111, 139, 0.45)";
    if (bonus) ctx.globalAlpha = 0.6;
    ctx.lineWidth = Math.max(1, size * 0.035);
    roundRect(ctx, x + size * 0.11, y + size * 0.11, size * 0.78, size * 0.78, r * 0.7);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

const SQUARE_COLORS: Record<string, [string, string, string]> = {
  DW: ["#5c3a3a", "#4a2e2e", "#d08a8a"],
  QL: ["#1a4a5c", "#143a48", "#7fc4dc"],
  DL: ["#3a4a5c", "#2e3e4a", "#9fb4c8"],
  ZAP: ["#4a3a10", "#3a2a08", YELLOW],
};

function drawBoard(
  ctx: CanvasRenderingContext2D,
  d: MoveCardData,
  x0: number,
  y0: number,
  size: number,
  bonus: Map<string, BonusRun>,
) {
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
        const run = bonus.get(`${x},${y}`);
        drawTile(ctx, cx, cy, cell, tile.letter, {
          isBlank: tile.isBlank,
          lit: lit.has(`${x},${y}`),
          bonus: run?.kind,
          // The whole word is the light's frame.
          light: run && {
            x: x0 + run.x0 * (cell + gap),
            y: y0 + run.y0 * (cell + gap),
            w: (run.x1 - run.x0) * (cell + gap) + cell,
            h: (run.y1 - run.y0) * (cell + gap) + cell,
          },
        });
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

/**
 * Draw the whole card. `logo` is the compact WWZ tile logo. `bonusColors`
 * (a 2.0 proposal, off by default) colors Bitcoin words orange and Nostr
 * words purple, on the board, in the word and in the chips.
 */
export function drawMoveCard(
  ctx: CanvasRenderingContext2D,
  d: MoveCardData,
  logo?: HTMLImageElement | null,
  options: { bonusColors?: boolean } = {},
) {
  const bonus = options.bonusColors ? bonusCells(d) : new Map<string, BonusRun>();
  const W = MOVE_CARD_WIDTH;
  const H = MOVE_CARD_HEIGHT;
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  // Board, left.
  const boardSize = 540;
  const by = (H - boardSize) / 2;
  drawBoard(ctx, d, 45, by, boardSize, bonus);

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
  const wordKind =
    options.bonusColors && (d.bonusWords ?? []).some((w) => w.toUpperCase() === d.word.toUpperCase())
      ? bonusKind(d.word)
      : undefined;
  const gap = 8;
  const tile = Math.min(76, (rw - gap * (letters.length - 1)) / letters.length);
  const rowLight = { x: rx, y: 176, w: letters.length * (tile + gap) - gap, h: tile };
  letters.forEach((t, i) => {
    drawTile(ctx, rx + i * (tile + gap), 176, tile, t.letter, {
      isBlank: t.isBlank,
      bonus: wordKind,
      light: rowLight,
    });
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
  type Chip = { text: string; kind?: BonusKind };
  const chips: Chip[] = [
    ...(d.bingo ? [{ text: "All 7 tiles" }] : []),
    ...(d.bonusWords ?? []).map((w): Chip =>
      options.bonusColors
        ? { text: `${bonusKind(w) === "nostr" ? "Nostr" : "Bitcoin"} word ${w.toUpperCase()}`, kind: bonusKind(w) }
        : { text: `Bonus word ${w.toUpperCase()}` },
    ),
  ];
  let chipX = rx;
  const chipY = pointsY + 26;
  ctx.font = `700 17px ${FONT}`;
  for (const chip of chips) {
    const icon = chip.kind ? 22 : 0;
    const w = ctx.measureText(chip.text).width + 26 + icon;
    if (chipX + w > rx + rw) break;
    roundRect(ctx, chipX, chipY, w, 32, 8);
    ctx.fillStyle = chip.kind ? BONUS_STYLE[chip.kind].chip : "rgba(255, 204, 0, 0.14)";
    ctx.fill();
    const ink = chip.kind ? BONUS_STYLE[chip.kind].label : YELLOW;
    if (chip.kind === "nostr") {
      ctx.save();
      ctx.translate(chipX + 10, chipY + 7);
      ctx.scale(18 / 33, 18 / 33);
      ctx.translate(-17.5, -16);
      ctx.fillStyle = ink;
      ctx.fill(new Path2D(OSTRICH_PATH));
      ctx.restore();
    } else if (chip.kind === "bitcoin") {
      ctx.fillStyle = ink;
      ctx.font = `700 19px ${FONT}`;
      ctx.textBaseline = "middle";
      ctx.fillText("₿", chipX + 11, chipY + 17);
      ctx.font = `700 17px ${FONT}`;
    }
    ctx.fillStyle = ink;
    ctx.textBaseline = "middle";
    ctx.fillText(chip.text, chipX + 13 + icon, chipY + 17);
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
export async function renderMoveCard(
  d: MoveCardData,
  options: { bonusColors?: boolean } = {},
): Promise<Blob> {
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
  drawMoveCard(ctx, d, logo, options);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not draw the move image"))), "image/png"),
  );
}
