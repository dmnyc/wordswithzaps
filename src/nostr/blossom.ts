/**
 * Blossom uploads (BUD-01/02): a blob is PUT to a server with a signed
 * kind 24242 authorization that names its SHA-256 hash, and the server
 * answers with a descriptor { url, sha256, size, type }. The upload is signed
 * by the player's own key, so on blossom.band it lands on their npub's own
 * address (https://<npub>.blossom.band/<sha256>.<ext>).
 */
import { whileBusy } from "../utils/busy";
import { NDKEvent, type NDKSigner } from "@nostr-dev-kit/ndk";
import { getNDK, signWithTimeout } from "./client";

export const DEFAULT_BLOSSOM_SERVER = "https://blossom.band";
/** Tried when the default server refuses an image or can't be reached. */
export const BACKUP_BLOSSOM_SERVER = "https://blossom.primal.net";
const BLOSSOM_AUTH_KIND = 24242;
const AUTH_LIFETIME_S = 5 * 60;

export interface BlobDescriptor {
  url: string;
  sha256: string;
  size: number;
  type?: string;
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The unsigned kind 24242 event that allows uploading exactly this blob. */
export function blossomUploadAuth(
  sha256: string,
  description: string,
  now: number = Math.floor(Date.now() / 1000),
): { kind: number; content: string; created_at: number; tags: string[][] } {
  return {
    kind: BLOSSOM_AUTH_KIND,
    content: description,
    created_at: now,
    tags: [
      ["t", "upload"],
      ["x", sha256],
      ["expiration", String(now + AUTH_LIFETIME_S)],
    ],
  };
}

/** A descriptor is only trusted if it is for the blob that was sent. */
export function checkDescriptor(
  value: unknown,
  sha256: string,
): BlobDescriptor {
  const d = value as Partial<BlobDescriptor> | null;
  if (!d || typeof d.url !== "string" || !/^https:\/\//i.test(d.url)) {
    throw new Error("Upload failed: the server sent no link");
  }
  if (typeof d.sha256 === "string" && d.sha256.toLowerCase() !== sha256) {
    throw new Error("Upload failed: the server stored a different file");
  }
  return {
    url: d.url,
    sha256,
    size: typeof d.size === "number" ? d.size : 0,
    type: typeof d.type === "string" ? d.type : undefined,
  };
}

/**
 * JSON with every non-ASCII character escaped (\uXXXX). blossom.band reads
 * the header's base64 as single bytes, so raw UTF-8 (an emoji in a name)
 * comes out changed and the signature fails; escaped, it parses back to the
 * exact text that was signed.
 */
export function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

async function signAuth(
  template: ReturnType<typeof blossomUploadAuth>,
  signer?: NDKSigner,
): Promise<string> {
  const ndk = getNDK();
  if (!signer && !ndk.signer) throw new Error("No signer available");
  const event = new NDKEvent(ndk);
  event.kind = template.kind;
  event.content = template.content;
  event.created_at = template.created_at;
  event.tags = template.tags;
  await signWithTimeout(event, signer);
  return `Nostr ${btoa(asciiJson(event.rawEvent()))}`;
}

/** How long one server gets: slow phone uploads need more for bigger files. */
const serverTimeoutMs = (bytes: number) => Math.min(120_000, 30_000 + bytes / 50);

/**
 * Upload a blob with the signed-in user's key. One signature covers every
 * server: they're tried in order until one takes it. If none does, the error
 * says what each one answered.
 */
export function uploadToBlossom(
  ...args: Parameters<typeof uploadToServers>
): Promise<BlobDescriptor> {
  return whileBusy(() => uploadToServers(...args));
}

async function uploadToServers(
  blob: Blob,
  options: {
    servers?: string[];
    description?: string;
    signal?: AbortSignal;
    /** How long each server gets, instead of a limit that grows with the file. */
    serverMs?: number;
    /** Signs instead of whoever is signed in. */
    signer?: NDKSigner;
  } = {},
): Promise<BlobDescriptor> {
  const servers = options.servers?.length ? options.servers : [DEFAULT_BLOSSOM_SERVER];
  const bytes = await blob.arrayBuffer();
  const sha256 = await sha256Hex(bytes);
  const authorization = await signAuth(
    blossomUploadAuth(sha256, options.description ?? "Upload image"),
    options.signer,
  );
  const failures: string[] = [];
  for (const server of servers) {
    // Only a list needs a limit per server; a caller's own signal still applies.
    const timer = new AbortController();
    const timeout = setTimeout(
      () => timer.abort(),
      options.serverMs ?? serverTimeoutMs(blob.size),
    );
    const stop = () => timer.abort();
    options.signal?.addEventListener("abort", stop);
    try {
      const response = await fetch(`${server.replace(/\/+$/, "")}/upload`, {
        method: "PUT",
        headers: {
          Authorization: authorization,
          "Content-Type": blob.type || "application/octet-stream",
          "X-SHA-256": sha256,
        },
        body: bytes,
        signal: timer.signal,
      });
      if (!response.ok) {
        const reason = response.headers.get("x-reason")?.slice(0, 60);
        throw new Error(`${response.status}${reason ? ` (${reason})` : ""}`);
      }
      return checkDescriptor(await response.json(), sha256);
    } catch (err) {
      if (options.signal?.aborted) throw err;
      const reason = timer.signal.aborted
        ? "it took too long"
        : err instanceof TypeError
          ? "no connection" // what fetch throws when it gets no answer
          : String(err instanceof Error ? err.message : err).replace(/^Upload failed: /, "");
      console.warn(`[Blossom] ${server} didn't take the upload:`, err);
      failures.push(servers.length > 1 ? `${new URL(server).host}: ${reason}` : reason);
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", stop);
    }
  }
  throw new Error(`Upload failed: ${failures.join(", ")}`);
}
