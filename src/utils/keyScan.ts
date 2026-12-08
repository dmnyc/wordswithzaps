/**
 * Reads a secret key back off a backup sheet: from the camera, a photo or
 * screenshot, or the PDF itself. Adapted from Sidecar's scanner
 * (scan-qr.js and the import helpers in sidepanel.js).
 *
 * Everything runs in the browser. QR decoding uses the browser's built-in
 * BarcodeDetector where there is one (Chrome, Android) and jsQR elsewhere
 * (Safari, Firefox); jsQR only loads when it's needed.
 */

const KEY_RE = /(?:nostr:)?((?:nsec|ncryptsec)1[a-z0-9]{20,})/i;

/** Every ncryptsec is 162 characters: NIP-49's 91 bytes, bech32 encoded. */
export const NCRYPTSEC_LENGTH = 162;

/** The first nsec or ncryptsec in some text, lowercased, or "". */
export function extractSecretFromText(text: string): string {
  const m = KEY_RE.exec(String(text || ""));
  return m ? m[1].toLowerCase() : "";
}

/**
 * Finds the key in a PDF content stream. The encrypted sheet prints its
 * ncryptsec over several lines, each its own `(...) Tj` string, so when a
 * string ends in the start of an ncryptsec, the strings after it are joined on
 * (only while they're pure key characters) until the key is whole.
 */
export function extractSecretFromPdfText(text: string): string {
  const s = String(text || "");
  const runs: string[] = [];
  const re = /\(((?:\\[\s\S]|[^\\)])*)\)\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) runs.push(m[1].replace(/\\([()\\])/g, "$1"));
  for (let i = 0; i < runs.length; i++) {
    const head = /(?:nostr:)?(ncryptsec1[a-z0-9]*)$/i.exec(runs[i]);
    if (!head) continue;
    let key = head[1];
    for (
      let j = i + 1;
      j < runs.length && key.length < NCRYPTSEC_LENGTH && /^[a-z0-9]+$/i.test(runs[j]);
      j++
    ) {
      key += runs[j];
    }
    if (key.length >= NCRYPTSEC_LENGTH) {
      return key.slice(0, NCRYPTSEC_LENGTH).toLowerCase();
    }
  }
  return extractSecretFromText(s);
}

/** Bytes as a one-char-per-byte string, so offsets line up with the buffer. */
function latin1(bytes: Uint8Array): string {
  let out = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return out;
}

/**
 * Reads the key straight out of a backup sheet PDF. The sheet draws the key as
 * real text, so no image decoding is needed. A PDF re-saved by another app may
 * have compressed streams; those get inflated and searched too.
 */
export async function secretFromPdfFile(file: Blob): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const raw = latin1(buf);
  const direct = extractSecretFromPdfText(raw);
  if (direct) return direct;

  if (typeof DecompressionStream === "function") {
    const re = /stream\r?\n/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw))) {
      const start = m.index + m[0].length;
      let end = raw.indexOf("endstream", start);
      if (end === -1) continue;
      // Drop the line break before "endstream"; inflating rejects trailing bytes.
      while (end > start && (buf[end - 1] === 0x0a || buf[end - 1] === 0x0d)) end--;
      try {
        const inflated = await new Response(
          new Blob([buf.subarray(start, end)])
            .stream()
            .pipeThrough(new DecompressionStream("deflate")),
        ).arrayBuffer();
        const found = extractSecretFromPdfText(latin1(new Uint8Array(inflated)));
        if (found) return found;
      } catch {
        // Not a compressed stream, or a damaged one: try the next.
      }
    }
  }
  throw new Error("No key found in that PDF. Is it a Words With Zaps backup sheet?");
}

type QrReader = (
  source: CanvasImageSource,
  width: number,
  height: number,
) => Promise<string>;

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type BarcodeDetectorCtor = new (opts: { formats: string[] }) => BarcodeDetectorLike;

/**
 * A QR reader for images and video frames: the built-in BarcodeDetector when
 * the browser has one, otherwise jsQR (loaded now). Returns "" when no code is
 * found.
 */
export async function createQrReader(): Promise<QrReader> {
  const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor })
    .BarcodeDetector;
  if (typeof Detector === "function") {
    try {
      const detector = new Detector({ formats: ["qr_code"] });
      return async (source) => {
        const hits = await detector.detect(source);
        return hits.length ? hits[0].rawValue : "";
      };
    } catch {
      // QR not supported by this detector: use jsQR.
    }
  }
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  return async (source, width, height) => {
    if (!width || !height) return "";
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return "";
    ctx.drawImage(source, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    // attemptBoth also reads a photo of a screen showing an inverted code.
    const result = jsQR(data, width, height, { inversionAttempts: "attemptBoth" });
    return result?.data ?? "";
  };
}

/**
 * Reads the key from a photo or screenshot of a backup sheet. Tries several
 * sizes: a small pass is quick for a close crop, and the larger ones rescue a
 * photo of the whole page, where the code is a small part of the frame.
 */
export async function secretFromImageFile(file: Blob): Promise<string> {
  if (file.type && !file.type.startsWith("image/")) {
    throw new Error("That file isn't an image or a PDF.");
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("Couldn't read that image.");
  }
  try {
    const read = await createQrReader();
    const canvas = document.createElement("canvas");
    for (const edge of [1400, 2400, 4000]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0, w, h);
      const text = await read(canvas, w, h);
      if (!text) {
        if (scale === 1) break; // already at full size; bigger won't help
        continue;
      }
      const secret = extractSecretFromText(text);
      if (secret) return secret;
      throw new Error("That QR code isn't a secret key.");
    }
    throw new Error("No QR code found in that image.");
  } finally {
    bitmap.close();
  }
}

/** Reads a key from whichever the user picked: the PDF or an image of it. */
export function secretFromFile(file: File): Promise<string> {
  const isPdf = /pdf/i.test(file.type) || /\.pdf$/i.test(file.name);
  return isPdf ? secretFromPdfFile(file) : secretFromImageFile(file);
}
