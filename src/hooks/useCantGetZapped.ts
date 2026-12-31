import { WalletKind } from "../types/wallet";
import { useWallet } from "./useWallet";
import { useZapAddress } from "./useZapAddress";

/**
 * True when a wallet is connected but the profile has no Lightning address, so
 * nobody can zap you. Only for wallets we can fix that for: Spark, and NWC
 * wallets that come with an address.
 */
export function useCantGetZapped(): boolean {
  const { activeWallet, nwcLightningAddress } = useWallet();
  const fixable =
    activeWallet?.kind === WalletKind.SPARK ||
    (activeWallet?.kind === WalletKind.NWC &&
      Boolean(nwcLightningAddress || activeWallet.data?.lud16));
  return useZapAddress(fixable) === null && fixable;
}
