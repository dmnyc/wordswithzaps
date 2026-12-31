/** The square of a photo that becomes a profile picture. */
export const AVATAR_SIZE = 400;
export const MAX_ZOOM = 4;
const JPEG_QUALITY = 0.85;

export interface Crop {
  /** Center of the square, in the photo's own pixels. */
  cx: number;
  cy: number;
  /** 1 shows the largest square that fits. */
  zoom: number;
}

interface Size {
  width: number;
  height: number;
}

export const centered = ({ width, height }: Size): Crop => ({ cx: width / 2, cy: height / 2, zoom: 1 });

/** The side of the square, in the photo's own pixels. */
export const sideOf = (crop: Crop, { width, height }: Size) => Math.min(width, height) / crop.zoom;

const between = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);

/** The nearest crop with no empty edges. */
export function keepInside(crop: Crop, size: Size): Crop {
  const zoom = between(crop.zoom, 1, MAX_ZOOM);
  const half = sideOf({ ...crop, zoom }, size) / 2;
  return {
    zoom,
    cx: between(crop.cx, half, size.width - half),
    cy: between(crop.cy, half, size.height - half),
  };
}

/** Moves the photo by a drag, given in screen pixels over a square `view` pixels wide. */
export function dragged(crop: Crop, dx: number, dy: number, view: number, size: Size): Crop {
  const scale = sideOf(crop, size) / view;
  return keepInside({ ...crop, cx: crop.cx - dx * scale, cy: crop.cy - dy * scale }, size);
}

/** The chosen square as a small JPEG. Redrawing also drops where a photo was taken. */
export function cropToDataUrl(image: HTMLImageElement, crop: Crop): string {
  const size = { width: image.naturalWidth, height: image.naturalHeight };
  const side = sideOf(crop, size);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't edit pictures.");
  ctx.fillStyle = "#141414"; // behind a see-through PNG
  ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, crop.cx - side / 2, crop.cy - side / 2, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
}
