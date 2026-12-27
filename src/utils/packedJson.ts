/**
 * JSON packed small for NIP-44, which encrypts at most 65,535 bytes: gzipped,
 * in base64 behind a "gz:" prefix, or plain where the browser can't compress.
 */

export const MAX_PACKED_LENGTH = 65_535;
const GZIP_PREFIX = "gz:";

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes: Uint8Array<ArrayBuffer>, stream: GenericTransformStream): Promise<Uint8Array<ArrayBuffer>> {
  const out = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export async function packJson(value: unknown): Promise<string> {
  const json = JSON.stringify(value);
  if (typeof CompressionStream === "undefined") return json;
  const gz = await pipe(new TextEncoder().encode(json), new CompressionStream("gzip"));
  return GZIP_PREFIX + toBase64(gz);
}

/** Reads either format. Throws when it's neither. */
export async function unpackJson(text: string): Promise<unknown> {
  if (!text.startsWith(GZIP_PREFIX)) return JSON.parse(text);
  const raw = await pipe(fromBase64(text.slice(GZIP_PREFIX.length)), new DecompressionStream("gzip"));
  return JSON.parse(new TextDecoder().decode(raw));
}
