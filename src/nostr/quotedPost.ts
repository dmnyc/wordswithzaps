/** The post behind a `nostr:nevent1…`, `note1…` or `naddr1…`, to show it as a card. */
import type { NDKEvent, NDKFilter } from "@nostr-dev-kit/ndk";
import { nip19 } from "nostr-tools";
import { fetchEvents } from "./client";

export interface QuotedPost {
  pubkey: string;
  kind: number;
  content: string;
  tags: string[][];
}

const found = new Map<string, QuotedPost>();

export const getCachedQuotedPost = (ref: string) => found.get(ref);
export const cacheQuotedPost = (ref: string, post: QuotedPost) => void found.set(ref, post);

/** Your relays, and the ones the address names. Null when none has it. */
export async function fetchQuotedPost(ref: string): Promise<QuotedPost | null> {
  const known = found.get(ref);
  if (known) return known;
  const target = nip19.decode(ref.replace(/^nostr:/, ""));
  let filter: NDKFilter;
  let hints: string[] = [];
  if (target.type === "note") filter = { ids: [target.data] };
  else if (target.type === "nevent") {
    filter = { ids: [target.data.id] };
    hints = target.data.relays ?? [];
  } else if (target.type === "naddr") {
    const { kind, pubkey, identifier } = target.data;
    filter = { kinds: [kind], authors: [pubkey], "#d": [identifier] };
    hints = target.data.relays ?? [];
  } else return null;

  const relayUrls = hints.filter((url) => /^wss:\/\//i.test(url)).slice(0, 3);
  const searches = [fetchEvents(filter)];
  if (relayUrls.length > 0) searches.push(fetchEvents(filter, { relayUrls }));
  // Whichever finds it first; an empty answer waits for the other.
  const event = await new Promise<NDKEvent | null>((resolve) => {
    let left = searches.length;
    for (const search of searches) {
      search
        .catch(() => [])
        .then((events: NDKEvent[]) => {
          left -= 1;
          const newest = events.reduce<NDKEvent | null>(
            (a, b) => (a && (a.created_at ?? 0) >= (b.created_at ?? 0) ? a : b),
            null,
          );
          if (newest || left === 0) resolve(newest);
        });
    }
  });
  if (!event) return null;
  const post = {
    pubkey: event.pubkey,
    kind: event.kind ?? 1,
    content: event.content,
    tags: event.tags,
  };
  found.set(ref, post);
  return post;
}
