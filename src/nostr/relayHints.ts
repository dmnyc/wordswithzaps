/**
 * Relay hints for the authors a post points at: each one's first public
 * write relay from their NIP-65 list, where an outbox reader looks first.
 * Lookups are cached by the client; a slow one never holds a post up for
 * long, it just leaves that author to the fallback hint.
 */
import { fetchUserWriteRelays } from "./client";
import { isRelayHint } from "./threadReply";

const LOOKUP_TIMEOUT_MS = 4000;

export async function writeRelayHints(
  pubkeys: (string | undefined)[],
): Promise<(pubkey: string) => string | undefined> {
  const wanted = Array.from(
    new Set(pubkeys.filter((pk): pk is string => !!pk && /^[0-9a-f]{64}$/i.test(pk)).map((pk) => pk.toLowerCase())),
  );
  const found = new Map<string, string>();
  await Promise.all(
    wanted.map(async (pk) => {
      const relays = await Promise.race([
        // Async wrapper so a lookup that throws outright is caught too.
        (async () => fetchUserWriteRelays(pk))().catch(() => [] as string[]),
        new Promise<string[]>((resolve) => setTimeout(() => resolve([]), LOOKUP_TIMEOUT_MS)),
      ]);
      const hint = relays.find((r) => isRelayHint(r));
      if (hint) found.set(pk, hint);
    }),
  );
  return (pubkey) => found.get(pubkey.toLowerCase());
}
