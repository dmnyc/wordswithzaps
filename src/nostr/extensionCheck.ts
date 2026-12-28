/**
 * Moving a key out of this browser deletes the copy here, so first make sure
 * the extension really has it: right account, able to sign, able to read games.
 */
import { verifyEvent, type Event } from "nostr-tools/pure";
import { withVisibleTimeout } from "../utils/visibleTimeout";

const ANSWER_MS = 60_000;

/** `window.nostr` is missing, often because the page loaded before the install. */
export class NoExtensionError extends Error {
  constructor() {
    super("No signer found. If you just installed one, reload the page.");
  }
}

interface ExtensionLike {
  getPublicKey: () => Promise<string>;
  signEvent: (event: {
    kind: number;
    created_at: number;
    tags: string[][];
    content: string;
  }) => Promise<unknown>;
  nip44?: unknown;
}

export async function assertExtensionHolds(
  pubkey: string,
  ext = (window as unknown as { nostr?: ExtensionLike }).nostr,
): Promise<void> {
  if (!ext) throw new NoExtensionError();

  const answered = await withVisibleTimeout(ext.getPublicKey(), ANSWER_MS, "Signer").catch(() => {
    throw new Error("Your signer didn't approve. Open it and try again.");
  });
  if (answered !== pubkey) {
    throw new Error(
      "Your signer is on a different account. Import this key there, switch to it, then try again.",
    );
  }
  if (!ext.nip44) {
    throw new Error("That signer can't open your games. Try Sidecar or Coaster.");
  }

  // Knowing the public key isn't having the secret one. Never published.
  const signed = await withVisibleTimeout(
    ext.signEvent({
      kind: 22242,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: "Moving your Words With Zaps key to this signer",
    }),
    ANSWER_MS,
    "Signer",
  ).catch(() => {
    throw new Error("Your signer didn't approve. Open it and try again.");
  });
  const event = signed as Event;
  let valid = false;
  try {
    // Field by field: a spread would carry over a cached "verified" mark.
    const { id, sig, kind, created_at, tags, content } = event;
    valid =
      event.pubkey === pubkey &&
      verifyEvent({ id, sig, kind, created_at, tags, content, pubkey });
  } catch {
    valid = false;
  }
  if (!valid) throw new Error("Your signer can't sign for this account yet.");
}
