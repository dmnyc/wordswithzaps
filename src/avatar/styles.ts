import { LETTER_VALUES } from "../engine/constants";
import { AVATAR_SIZE } from "./crop";

/** Profile pictures made here: the player's first letter as a tile. */
export const TILE_STYLES = {
  gold: { label: "Gold", from: "#ffe07a", to: "#f0b400", ink: "#1a1400" },
  ivory: { label: "Ivory", from: "#f7f2e3", to: "#ddd3b6", ink: "#1a1a1a" },
  orange: { label: "Orange", from: "#ffad4d", to: "#e87a06", ink: "#ffffff" },
  purple: { label: "Purple", from: "#a678f5", to: "#6a2fd0", ink: "#ffffff" },
  black: { label: "Black", from: "#363636", to: "#101010", ink: "#ffcc00" },
} as const;

export type TileStyle = keyof typeof TILE_STYLES;
export const TILE_STYLE_IDS = Object.keys(TILE_STYLES) as TileStyle[];

/** A style to start from, so new players don't all look alike. */
export const styleFor = (pubkey: string): TileStyle =>
  TILE_STYLE_IDS[(parseInt(pubkey.slice(0, 8), 16) || 0) % TILE_STYLE_IDS.length];

/** The first letter or digit of a name, or of anything else in it (an emoji). */
export function initialOf(name: string): string {
  const letter = /[\p{L}\p{N}]/u.exec(name)?.[0] ?? [...name.trim()][0] ?? "W";
  const upper = letter.toLocaleUpperCase("en");
  return [...upper].length === 1 ? upper : letter;
}

export const valueOf = (letter: string): number | undefined =>
  LETTER_VALUES[letter.normalize("NFD")[0]];

export function drawTileAvatar(ctx: CanvasRenderingContext2D, style: TileStyle, name: string) {
  const s = AVATAR_SIZE;
  const { from, to, ink } = TILE_STYLES[style];
  const letter = initialOf(name);
  const face = ctx.createLinearGradient(0, 0, s, s);
  face.addColorStop(0, from);
  face.addColorStop(1, to);
  ctx.fillStyle = face;
  ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const font = '"Helvetica Neue", Helvetica, Arial, sans-serif';
  ctx.font = `700 ${s * 0.56}px ${font}`;
  // Centered on what's drawn: letters differ in how much room they leave.
  const box = ctx.measureText(letter);
  ctx.fillText(letter, s / 2, s / 2 + (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2);
  const value = valueOf(letter);
  if (value !== undefined) {
    // Inside the circle most apps cut a picture to.
    ctx.font = `700 ${s * 0.13}px ${font}`;
    ctx.globalAlpha = 0.75;
    ctx.fillText(String(value), s * 0.77, s * 0.79);
    ctx.globalAlpha = 1;
  }
}

export function tileAvatarDataUrl(style: TileStyle, name: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  drawTileAvatar(ctx, style, name);
  return canvas.toDataURL("image/png");
}
