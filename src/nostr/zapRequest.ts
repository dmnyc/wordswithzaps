/**
 * The signed request inside a zap receipt (NIP-57), read as untrusted input:
 * anyone can publish a receipt that says anything.
 */
import { verifyEvent, type Event as NostrEvent } from "nostr-tools";

const HEX_64 = /^[0-9a-f]{64}$/;
const HEX_128 = /^[0-9a-f]{128}$/;

export const isPubkey = (value: unknown): value is string =>
  typeof value === "string" && HEX_64.test(value);

const isTags = (value: unknown): value is string[][] =>
  Array.isArray(value) &&
  value.every((tag) => Array.isArray(tag) && tag.every((part) => typeof part === "string"));

/**
 * Checks an event's id and signature. Copies the fields: verifyEvent trusts a
 * mark it leaves on objects it has seen.
 */
export function hasValidSignature(event: Partial<NostrEvent>): boolean {
  const { id, pubkey, created_at, kind, tags, content, sig } = event;
  if (
    !isPubkey(id) ||
    !isPubkey(pubkey) ||
    typeof sig !== "string" ||
    !HEX_128.test(sig) ||
    typeof created_at !== "number" ||
    typeof kind !== "number" ||
    typeof content !== "string" ||
    !isTags(tags)
  ) {
    return false;
  }
  try {
    return verifyEvent({ id, pubkey, created_at, kind, tags, content, sig });
  } catch {
    return false;
  }
}

/** Threads are read again and again; signatures are slow to check. */
const read = new Map<string, NostrEvent | null>();
const MAX_READ = 500;

function parse(description: string): NostrEvent | null {
  const known = read.get(description);
  if (known !== undefined) return known;
  let request: NostrEvent | null = null;
  try {
    const parsed = JSON.parse(description) as NostrEvent | null;
    if (parsed?.kind === 9734 && hasValidSignature(parsed)) request = parsed;
  } catch {
    // Not JSON.
  }
  if (read.size >= MAX_READ) read.clear();
  read.set(description, request);
  return request;
}

/**
 * The zap request in a receipt's tags, or null unless its sender signed it and
 * it was for the person the receipt names.
 */
export function readZapRequest(receiptTags: string[][]): NostrEvent | null {
  const description = receiptTags.find((t) => t[0] === "description")?.[1];
  if (!description) return null;
  const request = parse(description);
  if (!request) return null;
  const askedFor = request.tags.find((t) => t[0] === "p")?.[1]?.toLowerCase();
  const named = receiptTags.find((t) => t[0] === "p")?.[1]?.toLowerCase();
  if (!isPubkey(askedFor) || (named !== undefined && named !== askedFor)) return null;
  return request;
}
