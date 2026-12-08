import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Payment, TokenBalance } from "@breeztech/breez-sdk-spark/web";
import {
  USDB_TOKEN_IDENTIFIER,
  USDB_LABEL,
  USDB_DECIMALS,
  formatTokenAmount,
  parseTokenAmount,
  extractUsdbBalance,
  extractPaymentPreimage,
  mapSdkPayment,
} from "../../src/wallet/spark/index";
import {
  addWallet,
  clearAllWallets,
  getWalletStoreState,
  removeWallet,
  setActiveWallet,
  setWalletBalance,
  setWalletStableBalanceActive,
  setWalletUsdbBalance,
  subscribeToWalletStore,
} from "../../src/wallet/walletStore";
import { WalletKind } from "../../src/types/wallet";

describe("Spark USDB token formatting & parsing", () => {
  it("formats 6-decimal USDB base units accurately without floating point drift", () => {
    expect(formatTokenAmount(0n, USDB_DECIMALS)).toBe("0.00");
    expect(formatTokenAmount(5_000_000n, USDB_DECIMALS)).toBe("5.00");
    expect(formatTokenAmount(12_500_000n, USDB_DECIMALS)).toBe("12.50");
    expect(formatTokenAmount(1_234_567n, USDB_DECIMALS)).toBe("1.234567");
    expect(formatTokenAmount("100050000", USDB_DECIMALS)).toBe("100.05");
    expect(formatTokenAmount(-2_500_000n, USDB_DECIMALS)).toBe("-2.50");
  });

  it("handles minFractionDigits and clamping bounds", () => {
    expect(formatTokenAmount(5_000_000n, USDB_DECIMALS, 0)).toBe("5");
    expect(formatTokenAmount(5_100_000n, USDB_DECIMALS, 0)).toBe("5.1");
    expect(formatTokenAmount(5_000_000n, USDB_DECIMALS, 4)).toBe("5.0000");
    expect(formatTokenAmount(5_000_000n, USDB_DECIMALS, 12)).toBe("5.000000");
    expect(formatTokenAmount(5_000_000n, USDB_DECIMALS, -3)).toBe("5");
  });

  it("handles decimals=0, numeric truncation, empty string, and large bigints", () => {
    expect(formatTokenAmount(0n, 0)).toBe("0");
    expect(formatTokenAmount(42n, 0)).toBe("42");
    expect(formatTokenAmount(-42n, 0)).toBe("-42");
    expect(formatTokenAmount(1_500_000.9, USDB_DECIMALS)).toBe("1.50");
    expect(formatTokenAmount("", USDB_DECIMALS)).toBe("0.00");
    // Larger than Number.MAX_SAFE_INTEGER (9_007_199_254_740_991)
    expect(
      formatTokenAmount(123_456_789_012_345_678_901_234n, USDB_DECIMALS),
    ).toBe("123456789012345678.901234");
  });

  it("parses human USDB amounts into exact bigint base units", () => {
    expect(parseTokenAmount("1", USDB_DECIMALS)).toBe(1_000_000n);
    expect(parseTokenAmount("5.25", USDB_DECIMALS)).toBe(5_250_000n);
    expect(parseTokenAmount("$1,234.567890", USDB_DECIMALS)).toBe(
      1_234_567_890n,
    );
    expect(parseTokenAmount("  0.000001  ", USDB_DECIMALS)).toBe(1n);
    expect(parseTokenAmount("42", 0)).toBe(42n);
  });

  it("rejects invalid, zero, negative, or over-precision token amounts", () => {
    expect(() => parseTokenAmount("", USDB_DECIMALS)).toThrow();
    expect(() => parseTokenAmount("0", USDB_DECIMALS)).toThrow();
    expect(() => parseTokenAmount("0.000000", USDB_DECIMALS)).toThrow();
    expect(() => parseTokenAmount("-5", USDB_DECIMALS)).toThrow();
    expect(() => parseTokenAmount("abc", USDB_DECIMALS)).toThrow();
    expect(() => parseTokenAmount("1.1234567", USDB_DECIMALS)).toThrow();
    expect(() => parseTokenAmount("1.5", 0)).toThrow();
  });
});

describe("extractUsdbBalance", () => {
  const sampleToken: TokenBalance = {
    balance: 15_750_000n,
    tokenMetadata: {
      identifier: USDB_TOKEN_IDENTIFIER,
      issuerPublicKey: "02abcd",
      name: "USDB",
      ticker: USDB_LABEL,
      decimals: USDB_DECIMALS,
      maxSupply: 0n,
      isFreezable: false,
    },
  };

  const otherToken: TokenBalance = {
    balance: 99_000_000n,
    tokenMetadata: {
      identifier: "btkn1other000000000000000000000000000000000000000000000000",
      issuerPublicKey: "02ffff",
      name: "Other Token",
      ticker: "OTHR",
      decimals: 8,
      maxSupply: 0n,
      isFreezable: false,
    },
  };

  it("extracts USDB from a Map by token identifier", () => {
    const map = new Map<string, TokenBalance>([
      [USDB_TOKEN_IDENTIFIER, sampleToken],
    ]);
    const res = extractUsdbBalance(map);
    expect(res).toEqual({
      raw: 15_750_000n,
      formatted: "15.75",
      decimals: 6,
    });
  });

  it("extracts USDB from a Map by case-insensitive ticker fallback", () => {
    const map = new Map<string, TokenBalance>([
      [
        "btkn1alias",
        {
          ...sampleToken,
          balance: 3_250_000n,
          tokenMetadata: {
            ...sampleToken.tokenMetadata,
            identifier: "btkn1alias",
            ticker: "usdb",
          },
        },
      ],
    ]);
    expect(extractUsdbBalance(map)).toEqual({
      raw: 3_250_000n,
      formatted: "3.25",
      decimals: 6,
    });
  });

  it("extracts USDB from a plain object by ticker fallback", () => {
    const obj: Record<string, TokenBalance> = {
      "btkn1-some-alias": {
        ...sampleToken,
        balance: 2_000_000n,
      },
    };
    const res = extractUsdbBalance(obj);
    expect(res).toEqual({
      raw: 2_000_000n,
      formatted: "2.00",
      decimals: 6,
    });
  });

  it("extracts zero USDB balance and respects custom metadata decimals", () => {
    const zeroMap = new Map<string, TokenBalance>([
      [
        USDB_TOKEN_IDENTIFIER,
        {
          ...sampleToken,
          balance: 0n,
        },
      ],
    ]);
    expect(extractUsdbBalance(zeroMap)).toEqual({
      raw: 0n,
      formatted: "0.00",
      decimals: 6,
    });

    const twoDecMap = new Map<string, TokenBalance>([
      [
        USDB_TOKEN_IDENTIFIER,
        {
          balance: "425" as unknown as bigint,
          tokenMetadata: {
            ...sampleToken.tokenMetadata,
            decimals: 2,
          },
        },
      ],
    ]);
    expect(extractUsdbBalance(twoDecMap)).toEqual({
      raw: 425n,
      formatted: "4.25",
      decimals: 2,
    });
  });

  it("returns null when tokenBalances is empty, null, undefined, or has only non-USDB tokens", () => {
    expect(extractUsdbBalance(undefined)).toBeNull();
    expect(extractUsdbBalance(null)).toBeNull();
    expect(extractUsdbBalance(new Map())).toBeNull();
    expect(
      extractUsdbBalance(new Map([["btkn1other", otherToken]])),
    ).toBeNull();
    expect(extractUsdbBalance({ btkn1other: otherToken })).toBeNull();
  });
});

describe("mapSdkPayment & extractPaymentPreimage (SDK 0.29)", () => {
  it("maps a USDB Spark token payment", () => {
    const sdkPayment = {
      id: "pay-usdb-1",
      paymentType: "receive",
      status: "completed",
      amount: 10_500_000n,
      fees: 0n,
      timestamp: 1700000500,
      method: "token",
      details: {
        type: "token",
        metadata: {
          identifier: USDB_TOKEN_IDENTIFIER,
          issuerPublicKey: "02abcd",
          name: "USDB",
          ticker: "USDB",
          decimals: 6,
          maxSupply: 0n,
          isFreezable: false,
        },
        txHash: "txhash123",
        txType: "transfer",
        invoiceDetails: {
          invoice: "spark1...",
          description: "WWZ USDB game prize",
        },
      },
    } as unknown as Payment;

    const mapped = mapSdkPayment(sdkPayment);
    expect(mapped.asset).toBe("token");
    expect(mapped.type).toBe("incoming");
    expect(mapped.status).toBe("succeeded");
    expect(mapped.amountSats).toBe(0);
    expect(mapped.tokenIdentifier).toBe(USDB_TOKEN_IDENTIFIER);
    expect(mapped.tokenTicker).toBe("USDB");
    expect(mapped.tokenDecimals).toBe(6);
    expect(mapped.tokenAmountFormatted).toBe("10.50");
    expect(mapped.tokenAmountRaw).toBe("10500000");
    expect(mapped.description).toBe("WWZ USDB game prize");
    expect(mapped.conversionNote).toBeUndefined();
    expect(extractPaymentPreimage(sdkPayment)).toBe("");
  });

  it("maps a converted token payment without invoice description and unknown token fallback", () => {
    const autoConverted = {
      id: "pay-usdb-conv",
      paymentType: "send",
      status: "completed",
      amount: 2_500_000n,
      fees: 0n,
      timestamp: 1700000550,
      method: "token",
      details: {
        type: "token",
        metadata: {
          identifier: USDB_TOKEN_IDENTIFIER,
          issuerPublicKey: "02abcd",
          name: "USDB",
          ticker: "",
          decimals: 6,
          maxSupply: 0n,
          isFreezable: false,
        },
        txHash: "txhash-conv",
        txType: "transfer",
        conversionInfo: {
          type: "amm",
          poolId: "pool-1",
          conversionId: "conv-1",
          status: "completed",
          purpose: { type: "autoConversion" },
        },
      },
    } as unknown as Payment;

    const mapped = mapSdkPayment(autoConverted);
    expect(mapped.type).toBe("outgoing");
    expect(mapped.tokenTicker).toBe("USDB");
    // No memo: the transaction list titles conversion rows itself.
    expect(mapped.description).toBeUndefined();
    // Its own conversionInfo: the conversion step itself, a swap.
    expect(mapped.isSwap).toBe(true);
    expect(mapped.conversionNote).toBe("Auto-converted");

    const unknownToken = {
      id: "",
      paymentType: "receive",
      status: "pending",
      amount: 100n,
      fees: 0n,
      timestamp: 1700000560,
      method: "token",
      details: {
        type: "token",
        metadata: {
          identifier: "btkn1unknown",
          issuerPublicKey: "02abcd",
          name: "",
          ticker: "",
          decimals: 2,
          maxSupply: 0n,
          isFreezable: false,
        },
        txHash: "txhash-fallback-id",
        txType: "transfer",
      },
    } as unknown as Payment;

    const mappedUnknown = mapSdkPayment(unknownToken);
    expect(mappedUnknown.id).toBe("txhash-fallback-id");
    expect(mappedUnknown.status).toBe("pending");
    expect(mappedUnknown.tokenTicker).toBe("TOKEN");
    expect(mappedUnknown.tokenAmountFormatted).toBe("1.00");
    expect(mappedUnknown.description).toBeUndefined(); // titled "Token received/sent" in the list
  });

  it("maps a Lightning payment with preimage, zap request, and Stable Balance conversion", () => {
    const zapJson = JSON.stringify({
      kind: 9734,
      pubkey: "zapper-pk",
      content: "Nice word!",
    });

    const sdkPayment = {
      id: "pay-ln-1",
      paymentType: "receive",
      status: "completed",
      amount: 500n,
      fees: 2n,
      timestamp: 1700000600,
      method: "lightning",
      conversionDetails: {
        status: "completed",
        conversions: [{ provider: "amm", status: "completed" }],
      },
      details: {
        type: "lightning",
        description: "Zap payment",
        invoice: "lnbc5u...",
        destinationPubkey: "03def",
        htlcDetails: {
          paymentHash: "hash123",
          preimage: "preimage-abc",
          expiryTime: 1700001000,
          status: "preimageShared",
        },
        lnurlReceiveMetadata: {
          senderComment: "GG!",
          nostrZapRequest: zapJson,
        },
      },
    } as unknown as Payment;

    expect(extractPaymentPreimage(sdkPayment)).toBe("preimage-abc");

    const mapped = mapSdkPayment(sdkPayment);
    expect(mapped.asset).toBe("btc");
    expect(mapped.amountSats).toBe(500);
    expect(mapped.feesSats).toBe(2);
    expect(mapped.preimage).toBe("preimage-abc");
    expect(mapped.paymentHash).toBe("hash123");
    expect(mapped.zapRequestJson).toBe(zapJson);
    // Only conversionDetails: a real Lightning receive that was converted.
    expect(mapped.isSwap).toBe(false);
    expect(mapped.conversionNote).toBe("Converted to USDB");
  });

  it("maps the sats side of a conversion as a swap, not a receive", () => {
    const leg = {
      id: "pay-swap-sats",
      paymentType: "receive",
      status: "completed",
      amount: 4133n,
      fees: 0n,
      timestamp: 1700000700,
      method: "spark",
      details: {
        type: "spark",
        conversionInfo: {
          type: "amm",
          poolId: "pool-1",
          conversionId: "conv-2",
          status: "completed",
          purpose: { type: "selfTransfer" },
        },
      },
    } as unknown as Payment;

    const mapped = mapSdkPayment(leg);
    expect(mapped.asset).toBe("btc");
    expect(mapped.isSwap).toBe(true);
    expect(mapped.conversionNote).toBe("Swap");
  });

  it("maps Lightning description fallbacks from senderComment and lnurlPayInfo.comment", () => {
    const incomingComment = {
      id: "pay-ln-comment-in",
      paymentType: "receive",
      status: "completed",
      amount: 100n,
      fees: 0n,
      timestamp: 1700000610,
      method: "lightning",
      details: {
        type: "lightning",
        invoice: "lnbc1u...",
        destinationPubkey: "03def",
        htlcDetails: {
          paymentHash: "hash-in",
          expiryTime: 1700001000,
          status: "waitingForPreimage",
        },
        lnurlReceiveMetadata: {
          senderComment: "Great move!",
        },
      },
    } as unknown as Payment;

    expect(mapSdkPayment(incomingComment).description).toBe("Great move!");
    expect(mapSdkPayment(incomingComment).feesSats).toBeUndefined();
    expect(extractPaymentPreimage(incomingComment)).toBe("");

    const outgoingComment = {
      id: "pay-ln-comment-out",
      paymentType: "send",
      status: "completed",
      amount: 21n,
      fees: 1n,
      timestamp: 1700000620,
      method: "lightning",
      details: {
        type: "lightning",
        invoice: "lnbc210n...",
        destinationPubkey: "03def",
        htlcDetails: {
          paymentHash: "hash-out",
          preimage: "pre-out",
          expiryTime: 1700001000,
          status: "preimageShared",
        },
        lnurlPayInfo: {
          comment: "Thanks for playing!",
        },
      },
    } as unknown as Payment;

    const mappedOut = mapSdkPayment(outgoingComment);
    expect(mappedOut.type).toBe("outgoing");
    expect(mappedOut.description).toBe("Thanks for playing!");
    expect(mappedOut.preimage).toBe("pre-out");
  });

  it("maps Spark, deposit, and withdraw payments along with pending and failed statuses", () => {
    const sparkPayment = {
      id: "pay-spark-1",
      paymentType: "send",
      status: "pending",
      amount: 1000n,
      fees: 0n,
      timestamp: 1700000700,
      method: "spark",
      details: {
        type: "spark",
        invoiceDetails: {
          invoice: "spark1...",
          description: "Direct Spark transfer",
        },
        htlcDetails: {
          paymentHash: "spark-hash-1",
          preimage: "spark-preimage-1",
          expiryTime: 1700001700,
          status: "preimageShared",
        },
      },
    } as unknown as Payment;

    expect(extractPaymentPreimage(sparkPayment)).toBe("spark-preimage-1");
    const mappedSpark = mapSdkPayment(sparkPayment);
    expect(mappedSpark).toMatchObject({
      id: "pay-spark-1",
      type: "outgoing",
      status: "pending",
      asset: "btc",
      amountSats: 1000,
      feesSats: undefined,
      description: "Direct Spark transfer",
      paymentHash: "spark-hash-1",
      preimage: "spark-preimage-1",
    });

    const depositPayment = {
      id: "pay-deposit-1",
      paymentType: "receive",
      status: "completed",
      amount: 50_000n,
      fees: 0n,
      timestamp: 1700000800,
      method: "deposit",
      details: {
        type: "deposit",
        txId: "btc-tx-1",
        vout: 0,
      },
    } as unknown as Payment;

    expect(extractPaymentPreimage(depositPayment)).toBe("");
    expect(mapSdkPayment(depositPayment)).toMatchObject({
      id: "pay-deposit-1",
      type: "incoming",
      status: "succeeded",
      asset: "btc",
      amountSats: 50_000,
      description: "On-chain deposit",
    });

    const withdrawPayment = {
      id: "pay-withdraw-1",
      paymentType: "send",
      status: "failed",
      amount: 25_000n,
      fees: 450n,
      timestamp: 1700000900,
      method: "withdraw",
      details: {
        type: "withdraw",
        txId: "btc-tx-2",
        vout: 1,
        destinationAddress: "bc1qexample",
      },
    } as unknown as Payment;

    expect(extractPaymentPreimage(withdrawPayment)).toBe("");
    expect(mapSdkPayment(withdrawPayment)).toMatchObject({
      id: "pay-withdraw-1",
      type: "outgoing",
      status: "failed",
      asset: "btc",
      amountSats: 25_000,
      feesSats: 450,
      description: "On-chain withdrawal",
    });
  });

  it("normalizes millisecond timestamps to Unix seconds and handles undefined payments", () => {
    const msTimestamp = 1700000600123;
    const msPayment = {
      id: "pay-ms-1",
      paymentType: "receive",
      status: "completed",
      amount: 100n,
      fees: 0n,
      timestamp: msTimestamp,
      method: "spark",
      details: {
        type: "spark",
      },
    } as unknown as Payment;

    expect(mapSdkPayment(msPayment).createdAt).toBe(1700000600);

    const secPayment = {
      ...msPayment,
      id: "pay-sec-1",
      timestamp: 1700000600,
    } as unknown as Payment;
    expect(mapSdkPayment(secPayment).createdAt).toBe(1700000600);

    expect(extractPaymentPreimage(undefined)).toBe("");
  });
});

describe("walletStore USDB & Stable Balance state", () => {
  let backingStore: Map<string, string>;

  beforeEach(() => {
    backingStore = new Map<string, string>();
    const mockLocalStorage: Storage = {
      get length() {
        return backingStore.size;
      },
      clear: () => backingStore.clear(),
      getItem: (key: string) => backingStore.get(key) ?? null,
      key: (index: number) => Array.from(backingStore.keys())[index] ?? null,
      removeItem: (key: string) => {
        backingStore.delete(key);
      },
      setItem: (key: string, value: string) => {
        backingStore.set(key, value);
      },
    };
    vi.stubGlobal("localStorage", mockLocalStorage);
    clearAllWallets();
  });

  afterEach(() => {
    clearAllWallets();
    vi.unstubAllGlobals();
  });

  it("stores and caches USDB balances as JSON-safe strings and notifies listeners", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToWalletStore(listener);

    const wallet = addWallet(WalletKind.SPARK, "Spark Wallet");
    setWalletBalance(12_345);
    setWalletUsdbBalance("15750000", "15.75");

    const state = getWalletStoreState();
    expect(state.balance).toBe(12_345);
    expect(state.usdbBalanceRaw).toBe("15750000");
    expect(state.usdbBalanceFormatted).toBe("15.75");

    const cachedRaw = backingStore.get(`wordswithzaps_cached_usdb_${wallet.id}`);
    expect(cachedRaw).toBe(
      JSON.stringify({ raw: "15750000", formatted: "15.75" }),
    );
    expect(listener).toHaveBeenCalledTimes(3);

    unsubscribe();
  });

  it("toggles stableBalanceActive and avoids redundant notifications", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToWalletStore(listener);

    expect(getWalletStoreState().stableBalanceActive).toBe(false);

    setWalletStableBalanceActive(false);
    expect(listener).not.toHaveBeenCalled();

    setWalletStableBalanceActive(true);
    expect(getWalletStoreState().stableBalanceActive).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    setWalletStableBalanceActive(true);
    expect(listener).toHaveBeenCalledTimes(1);

    setWalletStableBalanceActive(false);
    expect(getWalletStoreState().stableBalanceActive).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
  });

  it("restores cached USDB balances on active wallet switch and clears on removal", () => {
    const w1 = addWallet(WalletKind.SPARK, "Spark 1");
    setWalletBalance(1000);
    setWalletUsdbBalance("5000000", "5.00");
    setWalletStableBalanceActive(true);

    // Ensure distinct IDs when adding second wallet in same ms
    vi.spyOn(Date, "now").mockReturnValueOnce(Number(w1.id) + 1);
    const w2 = addWallet(WalletKind.SPARK, "Spark 2");
    setActiveWallet(w2.id);
    expect(getWalletStoreState().usdbBalanceRaw).toBeNull();
    expect(getWalletStoreState().usdbBalanceFormatted).toBeNull();

    setWalletUsdbBalance("2500000", "2.50");
    setActiveWallet(w1.id);
    expect(getWalletStoreState().usdbBalanceRaw).toBe("5000000");
    expect(getWalletStoreState().usdbBalanceFormatted).toBe("5.00");

    removeWallet(w1.id);
    expect(getWalletStoreState().usdbBalanceRaw).toBeNull();
    expect(getWalletStoreState().usdbBalanceFormatted).toBeNull();
    expect(getWalletStoreState().stableBalanceActive).toBe(false);
  });
});

