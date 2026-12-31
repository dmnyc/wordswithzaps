import { useEffect, useSyncExternalStore } from "react";
import { getCurrentUser } from "../nostr/client";
import { checkZapAddress } from "../nostr/zapAddress";
import { getZapAddress, subscribeToZapAddress } from "../stores/zapAddressStore";

/**
 * The Lightning address on your own profile: null when there is none, and
 * undefined until that's known. Relays are only asked while `wanted`.
 */
export function useZapAddress(wanted: boolean): string | null | undefined {
  const pubkey = getCurrentUser()?.pubkey;
  const address = useSyncExternalStore(subscribeToZapAddress, () =>
    pubkey ? getZapAddress(pubkey) : undefined,
  );

  useEffect(() => {
    if (wanted && pubkey) void checkZapAddress(pubkey);
  }, [wanted, pubkey]);

  return address;
}
