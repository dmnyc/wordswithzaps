import { useEffect, useState } from "react";

/** The site's NIP-05 file (public/.well-known/nostr.json). */
const NIP05_PATH = "/.well-known/nostr.json";
/** The last key found in it, so a tester's screens don't wait for the answer. */
const LISTED_KEY = "wwz_listed_key";

/** Whether a NIP-05 file lists this key, under any name. */
export function listsPubkey(file: unknown, pubkey: string): boolean {
  const names = (file as { names?: unknown } | null)?.names;
  if (!names || typeof names !== "object") return false;
  return Object.values(names).some(
    (key) => typeof key === "string" && key.toLowerCase() === pubkey.toLowerCase(),
  );
}

let _file: Promise<unknown> | null = null;

/**
 * The file, asked for once per page load, so a key added or removed counts on
 * the next one. Rejects when it can't be read, and then the next call asks again.
 */
export function loadListedKeys(): Promise<unknown> {
  _file ??= fetch(NIP05_PATH, { cache: "no-cache" })
    .then((res) => {
      if (!res.ok) throw new Error(`nostr.json: ${res.status}`);
      return res.json() as Promise<unknown>;
    })
    .catch((err: unknown) => {
      _file = null;
      throw err;
    });
  return _file;
}

/** The last answer for this key on this device. */
export function wasListed(pubkey: string): boolean {
  try {
    return localStorage.getItem(LISTED_KEY) === pubkey;
  } catch {
    return false;
  }
}

function remember(pubkey: string, listed: boolean): void {
  try {
    if (listed) localStorage.setItem(LISTED_KEY, pubkey);
    else if (localStorage.getItem(LISTED_KEY) === pubkey) localStorage.removeItem(LISTED_KEY);
  } catch {
    /* Asked again next time. */
  }
}

/**
 * Whether the signed-in player's key is in the site's nostr.json. Decides who
 * sees the early access features. Until the file is read (or if it can't be),
 * the last answer on this device stands.
 */
export function useListedKey(pubkey: string | null | undefined): boolean {
  const [answer, setAnswer] = useState<{ pubkey: string; listed: boolean } | null>(null);
  useEffect(() => {
    if (!pubkey) return;
    let live = true;
    loadListedKeys()
      .then((file) => {
        const listed = listsPubkey(file, pubkey);
        remember(pubkey, listed);
        if (live) setAnswer({ pubkey, listed });
      })
      .catch(() => {
        /* Offline: the last answer stands. */
      });
    return () => {
      live = false;
    };
  }, [pubkey]);
  if (!pubkey) return false;
  return answer?.pubkey === pubkey ? answer.listed : wasListed(pubkey);
}
