import { nip19 } from "nostr-tools";

export type NoteSegment =
  | { type: "text"; text: string }
  | { type: "link"; url: string }
  | { type: "mention"; pubkey: string; raw: string };

const TOKEN_RE =
  /(nostr:(?:npub|nprofile)1[02-9ac-hj-np-z]+|https?:\/\/[^\s<>"]+)/gi;
const TRAILING_PUNCT_RE = /[.,!?;:)\]}'"]+$/;

/** Hex pubkey from a `nostr:npub…` / `nostr:nprofile…` URI, or null. */
export function mentionPubkey(uri: string): string | null {
  try {
    const decoded = nip19.decode(uri.replace(/^nostr:/i, ""));
    if (decoded.type === "npub") return decoded.data;
    if (decoded.type === "nprofile") return decoded.data.pubkey;
  } catch {
    // not a valid bech32 entity
  }
  return null;
}

/**
 * Split kind 1 note text into plain text, links, and profile mentions so it
 * can be rendered without dangerouslySetInnerHTML.
 */
export function splitNoteContent(content: string): NoteSegment[] {
  const out: NoteSegment[] = [];
  const pushText = (text: string) => {
    if (!text) return;
    const prev = out[out.length - 1];
    if (prev?.type === "text") prev.text += text;
    else out.push({ type: "text", text });
  };

  let last = 0;
  for (const match of content.matchAll(TOKEN_RE)) {
    const start = match.index ?? 0;
    let token = match[0];
    let trailing = "";
    if (!token.toLowerCase().startsWith("nostr:")) {
      const punct = token.match(TRAILING_PUNCT_RE)?.[0] ?? "";
      if (punct) {
        token = token.slice(0, -punct.length);
        trailing = punct;
      }
    }
    pushText(content.slice(last, start));
    if (token.toLowerCase().startsWith("nostr:")) {
      const pubkey = mentionPubkey(token);
      if (pubkey) out.push({ type: "mention", pubkey, raw: token });
      else pushText(token);
    } else {
      out.push({ type: "link", url: token });
    }
    pushText(trailing);
    last = start + match[0].length;
  }
  pushText(content.slice(last));
  return out;
}
