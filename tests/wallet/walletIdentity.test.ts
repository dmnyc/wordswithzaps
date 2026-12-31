import { describe, expect, it } from "vitest";
import { WalletKind, type Wallet } from "../../src/types/wallet";
import {
  getActiveWalletIdentity,
  getStoredWalletIdentity,
} from "../../src/wallet/walletIdentity";

function makeWallet(overrides: Partial<Wallet> & Pick<Wallet, "kind">): Wallet {
  return {
    id: "w-1",
    name: overrides.kind === WalletKind.NWC ? "NWC Wallet" : "Spark Wallet",
    active: true,
    ...overrides,
  };
}

describe("walletIdentity", () => {
  it("keeps Spark Wallet on the left chip and Breez address separate for right-side copy", () => {
    const spark = makeWallet({ kind: WalletKind.SPARK, name: "Spark Wallet" });
    const id = getActiveWalletIdentity(spark, {
      sparkLightningAddress: "daniel@breez.tips",
    });

    expect(id.chipPrimary).toBe("Spark Wallet");
    expect(id.chipDetail).toBeNull();
    expect(id.lightningAddress).toBe("daniel@breez.tips");
    expect(id.title).toBe("Spark Wallet");
    expect(id.typeBadge).toBe("Breez");
    expect(id.subtitle).toBe("daniel@breez.tips");
    expect(id.fullLabel).toBe("Spark Wallet · daniel@breez.tips");
  });

  it("falls back cleanly for Spark without a lightning address", () => {
    const spark = makeWallet({ kind: WalletKind.SPARK, name: "Spark Wallet" });
    const id = getActiveWalletIdentity(spark, { sparkLightningAddress: null });

    expect(id.chipPrimary).toBe("Spark Wallet");
    expect(id.chipDetail).toBeNull();
    expect(id.lightningAddress).toBeNull();
    expect(id.title).toBe("Spark Wallet");
    expect(id.typeBadge).toBe("Breez");
    expect(id.subtitle).toBe("Non-custodial");
  });

  it("shows NWC Wallet on the left and lud16 on the right when stored name defaulted to lud16", () => {
    const nwc = makeWallet({
      kind: WalletKind.NWC,
      name: "dan@coinos.io",
      data: { lud16: "dan@coinos.io", relays: ["wss://relay.coinos.io"] },
    });
    const id = getStoredWalletIdentity(nwc, {
      nwcLightningAddress: "dan@coinos.io",
    });

    expect(id.chipPrimary).toBe("NWC Wallet");
    expect(id.chipDetail).toBeNull();
    expect(id.lightningAddress).toBe("dan@coinos.io");
    expect(id.title).toBe("NWC Wallet");
    expect(id.typeBadge).toBeNull();
    expect(id.subtitle).toBe("dan@coinos.io");
    expect(id.fullLabel).toBe("NWC · dan@coinos.io");
  });

  it("shows NWC + alias on the left and lightning address on the right when custom alias exists", () => {
    const nwc = makeWallet({
      kind: WalletKind.NWC,
      name: "Alby Hub",
      data: {
        alias: "Alby Hub",
        lud16: "dan@getalby.com",
        relays: ["wss://relay.getalby.com/v1"],
      },
    });
    const id = getStoredWalletIdentity(nwc);

    expect(id.chipPrimary).toBe("NWC");
    expect(id.chipDetail).toBe("Alby Hub");
    expect(id.lightningAddress).toBe("dan@getalby.com");
    expect(id.title).toBe("Alby Hub");
    expect(id.typeBadge).toBe("NWC");
    expect(id.subtitle).toBe("dan@getalby.com");
    expect(id.fullLabel).toBe("Alby Hub (NWC) · dan@getalby.com");
  });

  it("shows NWC + alias when NWC wallet has alias but no lightning address", () => {
    const nwc = makeWallet({
      kind: WalletKind.NWC,
      name: "My Node",
      data: { alias: "My Node", relays: ["wss://relay.example.com"] },
    });
    const id = getStoredWalletIdentity(nwc);

    expect(id.chipPrimary).toBe("NWC");
    expect(id.chipDetail).toBe("My Node");
    expect(id.lightningAddress).toBeNull();
    expect(id.title).toBe("My Node");
    expect(id.typeBadge).toBe("NWC");
    expect(id.subtitle).toBe("relay.example.com");
    expect(id.fullLabel).toBe("My Node (NWC)");
  });

  it("shows NWC + relay host without duplicating host when stored name defaulted to relay host", () => {
    const nwc = makeWallet({
      kind: WalletKind.NWC,
      name: "relay.primal.net",
      data: { relays: ["wss://relay.primal.net"] },
    });
    const id = getStoredWalletIdentity(nwc);

    expect(id.chipPrimary).toBe("NWC");
    expect(id.chipDetail).toBe("relay.primal.net");
    expect(id.lightningAddress).toBeNull();
    expect(id.title).toBe("NWC Wallet");
    expect(id.typeBadge).toBeNull();
    expect(id.subtitle).toBe("relay.primal.net");
    expect(id.fullLabel).toBe("NWC · relay.primal.net");
  });

  it("shows Bitcoin Connect on the left and lightning address on the right when available", () => {
    const withAddr = getActiveWalletIdentity(null, {
      isBitcoinConnect: true,
      bitcoinConnectLightningAddress: "alice@getalby.com",
    });
    expect(withAddr.chipPrimary).toBe("Bitcoin Connect");
    expect(withAddr.chipDetail).toBeNull();
    expect(withAddr.lightningAddress).toBe("alice@getalby.com");
    expect(withAddr.subtitle).toBe("alice@getalby.com");

    const withoutAddr = getActiveWalletIdentity(null, {
      isBitcoinConnect: true,
    });
    expect(withoutAddr.chipPrimary).toBe("Bitcoin Connect");
    expect(withoutAddr.chipDetail).toBeNull();
    expect(withoutAddr.lightningAddress).toBeNull();
    expect(withoutAddr.subtitle).toBe("External wallet");
  });

  it("names the wallet behind Bitcoin Connect, unless that's just its address", () => {
    const named = (alias: string) =>
      getActiveWalletIdentity(null, {
        isBitcoinConnect: true,
        bitcoinConnectAlias: alias,
        bitcoinConnectLightningAddress: "alice@getalby.com",
      }).chipDetail;
    expect(named(" Alby Hub ")).toBe("Alby Hub");
    expect(named("alice@getalby.com")).toBeNull();
    expect(named("")).toBeNull();
  });
});
