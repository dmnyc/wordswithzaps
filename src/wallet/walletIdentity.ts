import { WalletKind, type Wallet } from "../types/wallet";

export interface WalletIdentity {
  /** Short wallet type label: "Spark" | "NWC" | "Bitcoin Connect" */
  typeLabel: string;
  /** Primary heading for Settings cards and dialogs */
  title: string;
  /** Subtle type pill beside `title` in Settings cards when helpful */
  typeBadge: string | null;
  /** Connected lightning address if known (shown on right with click-to-copy) */
  lightningAddress: string | null;
  /** Secondary line shown under `title` in Settings cards */
  subtitle: string;
  /** Leading label in the left provider chip (never truncated) */
  chipPrimary: string;
  /** Optional non-address qualifier in the left provider chip (e.g. NWC alias or relay host) */
  chipDetail: string | null;
  /** Complete label for tooltips and confirmation dialogs */
  fullLabel: string;
}

export interface WalletIdentityOptions {
  isBitcoinConnect?: boolean;
  sparkLightningAddress?: string | null;
  nwcLightningAddress?: string | null;
  bitcoinConnectLightningAddress?: string | null;
  /** What the wallet behind Bitcoin Connect calls itself. */
  bitcoinConnectAlias?: string | null;
}

function extractRelayHost(relay?: string): string | null {
  if (!relay) return null;
  try {
    return new URL(relay).host || null;
  } catch {
    return null;
  }
}

export function getStoredWalletIdentity(
  wallet: Wallet,
  options: Pick<
    WalletIdentityOptions,
    "sparkLightningAddress" | "nwcLightningAddress"
  > = {},
): WalletIdentity {
  if (wallet.kind === WalletKind.NWC) {
    const lightningAddress =
      (options.nwcLightningAddress || wallet.data?.lud16)?.trim() || null;
    const relayHost = extractRelayHost(wallet.data?.relays?.[0]);
    const rawAlias = (wallet.data?.alias || wallet.name || "").trim();
    const lower = rawAlias.toLowerCase();
    const isGenericOrDuplicate =
      !rawAlias ||
      lower === "nwc" ||
      lower === "nwc wallet" ||
      (lightningAddress !== null && lower === lightningAddress.toLowerCase()) ||
      (relayHost !== null && lower === relayHost.toLowerCase());
    const customName = isGenericOrDuplicate ? null : rawAlias;

    const title = customName ?? "NWC Wallet";
    const typeBadge = customName ? "NWC" : null;
    const subtitle = lightningAddress ?? relayHost ?? "Nostr Wallet Connect";
    const chipDetail = customName ?? (!lightningAddress ? relayHost : null);
    const chipPrimary = chipDetail ? "NWC" : "NWC Wallet";

    let fullLabel: string;
    if (customName && lightningAddress) {
      fullLabel = `${customName} (NWC) · ${lightningAddress}`;
    } else if (lightningAddress) {
      fullLabel = `NWC · ${lightningAddress}`;
    } else if (customName) {
      fullLabel = `${customName} (NWC)`;
    } else if (relayHost) {
      fullLabel = `NWC · ${relayHost}`;
    } else {
      fullLabel = "NWC Wallet";
    }

    return {
      typeLabel: "NWC",
      title,
      typeBadge,
      lightningAddress,
      subtitle,
      chipPrimary,
      chipDetail,
      fullLabel,
    };
  }

  // Spark (Breez SDK Spark)
  const lightningAddress = options.sparkLightningAddress?.trim() || null;
  return {
    typeLabel: "Spark",
    title: "Spark Wallet",
    typeBadge: "Breez",
    lightningAddress,
    subtitle: lightningAddress ?? "Non-custodial",
    chipPrimary: "Spark Wallet",
    chipDetail: null,
    fullLabel: lightningAddress
      ? `Spark Wallet · ${lightningAddress}`
      : "Spark Wallet",
  };
}

export function getActiveWalletIdentity(
  activeWallet: Wallet | null,
  options: WalletIdentityOptions = {},
): WalletIdentity {
  if (!activeWallet && options.isBitcoinConnect) {
    const lightningAddress =
      options.bitcoinConnectLightningAddress?.trim() || null;
    const alias = options.bitcoinConnectAlias?.trim() || null;
    return {
      typeLabel: "Bitcoin Connect",
      title: "Bitcoin Connect",
      typeBadge: null,
      lightningAddress,
      subtitle: lightningAddress ?? "External wallet",
      chipPrimary: "Bitcoin Connect",
      chipDetail: alias && alias !== lightningAddress ? alias : null,
      fullLabel: lightningAddress
        ? `Bitcoin Connect · ${lightningAddress}`
        : "Bitcoin Connect",
    };
  }

  if (activeWallet) {
    return getStoredWalletIdentity(activeWallet, options);
  }

  return {
    typeLabel: "Wallet",
    title: "Wallet",
    typeBadge: null,
    lightningAddress: null,
    subtitle: "",
    chipPrimary: "Wallet",
    chipDetail: null,
    fullLabel: "Wallet",
  };
}
