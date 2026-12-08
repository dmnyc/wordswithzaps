/**
 * Nostr web clients a post can be opened in, picked under Preferences.
 * Each takes an nevent (id plus relay hints and author, so the client can
 * find the note). The list follows Sidecar's app directory; njump is left out
 * on purpose: it is a preview page, not a client you can reply from.
 */
import { nip19 } from "nostr-tools";

export interface NostrClient {
  id: string;
  name: string;
  noteUrl: (nevent: string) => string;
}

export const NOSTR_CLIENTS: NostrClient[] = [
  { id: "jumble", name: "Jumble", noteUrl: (n) => `https://jumble.social/notes/${n}` },
  { id: "primal", name: "Primal", noteUrl: (n) => `https://primal.net/e/${n}` },
  { id: "yakihonne", name: "YakiHonne", noteUrl: (n) => `https://yakihonne.com/note/${n}` },
  { id: "coracle", name: "Coracle", noteUrl: (n) => `https://coracle.social/notes/${n}` },
  { id: "iris", name: "Iris", noteUrl: (n) => `https://iris.to/${n}` },
  { id: "snort", name: "Snort", noteUrl: (n) => `https://snort.social/e/${n}` },
  { id: "nostrudel", name: "noStrudel", noteUrl: (n) => `https://nostrudel.ninja/#/n/${n}` },
];

export const DEFAULT_NOSTR_CLIENT_ID = "jumble";

export function nostrClientById(id: string | null | undefined): NostrClient {
  return (
    NOSTR_CLIENTS.find((c) => c.id === id) ??
    NOSTR_CLIENTS.find((c) => c.id === DEFAULT_NOSTR_CLIENT_ID)!
  );
}

/** A link to a note in `client`, or null if the id can't be encoded. */
export function noteLinkIn(
  client: NostrClient,
  note: { id: string; relays?: string[]; author?: string },
): string | null {
  try {
    return client.noteUrl(
      nip19.neventEncode({
        id: note.id,
        relays: note.relays?.length ? note.relays : undefined,
        author: note.author && /^[0-9a-f]{64}$/.test(note.author) ? note.author : undefined,
      }),
    );
  } catch {
    return null;
  }
}
