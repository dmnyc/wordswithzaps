/**
 * Whether your own profile names a Lightning address. Without one nobody can
 * zap you, even with a wallet connected, so the wallet and the lobby say so
 * until it's published.
 */
import { getCachedProfile } from "./profiles";
import { getZapAddress, noteZapAddress, zapAddressSeenAt } from "../stores/zapAddressStore";
import { readOwnProfile, type ProfileFields } from "./profileEdit";

/** How long "none" is trusted: it may have been published on another device. */
const RECHECK_MS = 5 * 60_000;

const addressIn = (fields: ProfileFields | null): string | null =>
  typeof fields?.lud16 === "string" ? fields.lud16.trim() || null : null;

/** Your newest profile, read from relays. Throws when it can't be read. */
export async function readZapProfile(
  pubkey: string,
): Promise<{ address: string | null; fields: ProfileFields | null }> {
  const { fields } = await readOwnProfile(pubkey);
  const address = addressIn(fields);
  noteZapAddress(pubkey, address);
  return { address, fields };
}

/** Find out whether an address is published, asking relays only when unsure. */
export async function checkZapAddress(pubkey: string): Promise<void> {
  const last = getZapAddress(pubkey);
  if (last || Date.now() - zapAddressSeenAt(pubkey) < RECHECK_MS) return;
  const cached = getCachedProfile(pubkey)?.lud16?.trim();
  if (cached && last === undefined) {
    noteZapAddress(pubkey, cached);
    return;
  }
  // Not readable: say nothing rather than guess.
  await readZapProfile(pubkey).catch(() => {});
}
