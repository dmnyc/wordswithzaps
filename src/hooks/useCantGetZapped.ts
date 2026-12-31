import { useEffect, useSyncExternalStore } from "react";
import { getCurrentUser } from "../nostr/client";
import { checkZapAddress } from "../nostr/zapAddress";
import { getZapAddress, subscribeToZapAddress } from "../stores/zapAddressStore";
import { WalletKind } from "../types/wallet";
import { useWallet } from "./useWallet";

/**
 * True when a wallet is connected but the profile has no Lightning address, so
 * nobody can zap you. Only for wallets we can fix that for: Spark, and NWC
 * wallets that come with an address.
 */
export function useCantGetZapped(): boolean {
  const { activeWallet, nwcLightningAddress } = useWallet();
  const pubkey = getCurrentUser()?.pubkey;
  const fixable =
    activeWallet?.kind === WalletKind.SPARK ||
    (activeWallet?.kind === WalletKind.NWC &&
      Boolean(nwcLightningAddress || activeWallet.data?.lud16));
  const address = useSyncExternalStore(subscribeToZapAddress, () =>
    pubkey ? getZapAddress(pubkey) : undefined,
  );

  useEffect(() => {
    if (fixable && pubkey) void checkZapAddress(pubkey);
  }, [fixable, pubkey]);

  return fixable && address === null;
}
