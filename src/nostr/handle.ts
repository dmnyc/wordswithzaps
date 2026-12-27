/**
 * A player's Words With Zaps handle: the name nostr.json gives their key. It
 * can be added to their profile as its NIP-05 address, and nothing else in the
 * profile changes.
 */
import { restoreVersion, scanVersions } from "./lazarus/recovery";
import { saveVersion } from "./lazarus/savedVersions";
import { namesKey } from "./nip05";

export const HANDLE_DOMAIN = "wordswithzaps.top";

/** The handle a nostr.json gives this key, or null. */
export function handleIn(file: unknown, pubkey: string): string | null {
  const names = (file as { names?: unknown } | null)?.names;
  if (!names || typeof names !== "object") return null;
  const name = Object.entries(names).find(
    ([n, key]) =>
      /^[\w.-]+$/.test(n) &&
      n !== "_" &&
      typeof key === "string" &&
      key.toLowerCase() === pubkey.toLowerCase(),
  )?.[0];
  return name ? `${name}@${HANDLE_DOMAIN}` : null;
}

/**
 * Whether other apps can confirm the handle. They ask the bare domain and, by
 * NIP-05, must not follow a redirect.
 */
export async function handleVerifies(handle: string, pubkey: string): Promise<boolean> {
  const name = handle.slice(0, handle.lastIndexOf("@"));
  try {
    const res = await fetch(
      `https://${HANDLE_DOMAIN}/.well-known/nostr.json?name=${encodeURIComponent(name)}`,
      { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(6000) },
    );
    return res.ok && namesKey(await res.json(), name, pubkey);
  } catch {
    return false;
  }
}

/** The profile's content with only `nip05` changed, or null if it can't be read. */
export function withHandle(content: string, handle: string): string | null {
  try {
    const fields: unknown = JSON.parse(content);
    if (!fields || typeof fields !== "object" || Array.isArray(fields)) return null;
    // Every other field stays, whether we know it or not (such as displayName).
    return JSON.stringify({ ...fields, nip05: handle });
  } catch {
    return null;
  }
}

/**
 * Add the handle to the player's profile. The newest profile is confirmed on
 * their own relays and saved on this device first; if either can't be done,
 * nothing is signed. The saved one is listed in Edit Profile, to put back.
 */
export async function addHandleToProfile(
  pubkey: string,
  handle: string,
  onStep?: (step: string) => void,
): Promise<void> {
  onStep?.("Reading your profile…");
  const scan = await scanVersions(0, pubkey);
  if (!scan.currentConfirmed) {
    throw new Error("Your relays didn't answer, so nothing was changed. Try again.");
  }
  const current = scan.current?.event;
  if (!current) throw new Error("You don't have a profile yet. Add one in Edit Profile first.");
  const content = withHandle(current.content, handle);
  if (!content) throw new Error("Your profile couldn't be read, so nothing was changed.");
  if (!saveVersion(current)) {
    throw new Error("Your profile couldn't be backed up here, so nothing was changed.");
  }
  const result = await restoreVersion(scan, { ...current, content }, current, onStep);
  if (result.status !== "restored") {
    throw new Error(
      result.status === "changed"
        ? "Your profile just changed somewhere else. Try again."
        : "Your relays didn't answer, so nothing was changed. Try again.",
    );
  }
}
