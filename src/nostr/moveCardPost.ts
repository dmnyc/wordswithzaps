/**
 * The move image on a move post: drawn on the device when the turn editor
 * opens (so the player sees it before signing), uploaded to Blossom with the
 * player's key only when they confirm, and attached to the note as a link
 * plus a NIP-92 `imeta` tag.
 */
import {
  MOVE_CARD_HEIGHT,
  MOVE_CARD_WIDTH,
  moveCardAlt,
  type MoveCardData,
} from "../utils/moveCard";
import { uploadToBlossom } from "./blossom";

export interface MediaAttachment {
  url: string;
  sha256: string;
  size: number;
  mime: string;
  dim: string;
  alt: string;
}

const UPLOAD_TIMEOUT_MS = 45000;

/**
 * Upload the move image the player already saw in the preview. Throws if the
 * upload fails or takes too long, so the caller can say so instead of
 * posting something other than what was previewed.
 */
export function uploadMoveCard(
  png: Blob,
  data: MoveCardData,
  timeoutMs: number = UPLOAD_TIMEOUT_MS,
): Promise<MediaAttachment> {
  return uploadSnapshot(png, { description: `Words With Zaps: ${data.word}`, alt: moveCardAlt(data) }, timeoutMs);
}

/**
 * Upload any snapshot (move, challenge or result card, all 1200×630) the
 * player already saw. Throws on failure or timeout, like uploadMoveCard.
 */
export async function uploadSnapshot(
  png: Blob,
  info: { description: string; alt: string },
  timeoutMs: number = UPLOAD_TIMEOUT_MS,
): Promise<MediaAttachment> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const blob = await uploadToBlossom(png, {
      description: info.description,
      signal: controller.signal,
    });
    return {
      url: blob.url,
      sha256: blob.sha256,
      size: blob.size || png.size,
      mime: "image/png",
      dim: `${MOVE_CARD_WIDTH}x${MOVE_CARD_HEIGHT}`,
      alt: info.alt,
    };
  } catch (err) {
    if (controller.signal.aborted) throw new Error("the upload timed out");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Stands in for the image link in a preview until the image is uploaded. */
export const MEDIA_SLOT = "wwz-media-slot://move-image";

/** NIP-92 media tag for an attached image. */
export function imetaTag(media: MediaAttachment): string[] {
  return [
    "imeta",
    `url ${media.url}`,
    `m ${media.mime}`,
    `x ${media.sha256}`,
    `size ${media.size}`,
    `dim ${media.dim}`,
    `alt ${media.alt}`,
  ];
}

/**
 * Put the image link on its own line above the game link, so clients that
 * show both lead with the move image. Without the game link in the text it
 * goes at the end.
 */
export function withMediaLine(text: string, mediaUrl: string, gameLink?: string): string {
  if (gameLink) {
    const at = text.lastIndexOf(gameLink);
    if (at >= 0) return `${text.slice(0, at)}${mediaUrl}\n\n${text.slice(at)}`;
  }
  return `${text.trimEnd()}\n\n${mediaUrl}`;
}
