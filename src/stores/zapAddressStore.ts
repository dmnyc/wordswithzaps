/**
 * The Lightning address on each player's own profile, as last read from or
 * saved to their relays.
 */
/** Per player: the published address, or null once their relays say there is none. */
const known = new Map<string, { address: string | null; at: number }>();
const listeners = new Set<() => void>();
export function subscribeToZapAddress(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The published address, null when there is none, undefined when not known. */
export function getZapAddress(pubkey: string): string | null | undefined {
  return known.get(pubkey)?.address;
}

export function noteZapAddress(pubkey: string, found: string | null | undefined): void {
  const address = found?.trim() || null;
  const before = known.get(pubkey);
  known.set(pubkey, { address, at: Date.now() });
  if (!before || before.address !== address) listeners.forEach((listener) => listener());
}

/** When the address was last read or saved, in ms; 0 for never. */
export const zapAddressSeenAt = (pubkey: string): number => known.get(pubkey)?.at ?? 0;
