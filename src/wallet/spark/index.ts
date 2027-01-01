/**
 * Spark Wallet Module
 *
 * Self-custodial Lightning & Spark (BTC + USDB) wallet integration
 * using @breeztech/breez-sdk-spark v0.29.x.
 */

import { SignerReadError } from "../../nostr/signerCheck";
import { getBip39, getSparkWalletId, looksLikePhrase } from "./phrase";
import type {
  BreezSdk,
  ConversionOptions,
  Payment,
  PrepareLnurlPayRequest,
  PrepareSendPaymentRequest,
  SdkEvent,
  TokenBalance,
} from "@breeztech/breez-sdk-spark/web";
import {
  saveMnemonic,
  saveMnemonicCiphertext,
  loadMnemonic,
  hasMnemonic,
  deleteMnemonic,
  getOwnAddress,
  setOwnAddress,
  assertNoSavedMnemonic,
  setBackupConfirmed,
} from "./storage";
import type { SparkPayment } from "../../types/wallet";
import { extractBolt11AmountMsats } from "../zapHistory";
import { PAYMENT_FAILED, PaymentUnconfirmedError, paymentInHistory } from "../paymentOutcome";

// --- USDB Stable Balance Constants (Spark Mainnet) ---
export const USDB_TOKEN_IDENTIFIER =
  "btkn1xgrvjwey5ngcagvap2dzzvsy4uk8ua9x69k82dwvt5e7ef9drm9qztux87";
export const USDB_LABEL = "USDB";
export const USDB_DECIMALS = 6;

// --- State ---
let _sdkInstance: BreezSdk | null = null;
let _wasmInitialized = false;
let _currentPubkey: string | null = null;
let _currentWalletId: string | null = null;
let _eventListenerId: string | null = null;

// Observable state (simple callbacks for React integration)
type StateListener = () => void;
const stateListeners: Set<StateListener> = new Set();

let _walletBalance: number | null = null;
let _usdbBalanceRaw: string | null = null;
let _usdbBalanceFormatted: string | null = null;
let _stableBalanceActive = false;
let _sparkAddress: string | null = null;
let _walletInitialized = false;
let _sparkLoading = false;
let _lightningAddress: string | null = null;
let _recentPayments: SparkPayment[] = [];
let _hasSynced = false;
/** The first sync gave up, so the balance is unknown rather than on its way. */
let _syncFailed = false;
/**
 * Whether this session has downloaded the payment history. Tracked apart from
 * `_hasSynced`: the SDK saves the balance first, and after a reload it can
 * report "synced" with none of the payments saved.
 */
export type SparkHistorySync = "syncing" | "synced" | "failed";
let _historySync: SparkHistorySync = "syncing";
/** Goes up whenever the saved payments may have changed. */
let _historyVersion = 0;
let _firstSync: { sdk: BreezSdk; promise: Promise<void> } | null = null;
/** How long the first sync may take before the wallet counts as unreachable. */
const FIRST_SYNC_MAX_MS = 30_000;
/**
 * How long the payment history may take. The SDK downloads it 50 payments at a
 * time, oldest first, so a wallet with years of them needs minutes.
 */
const HISTORY_SYNC_MAX_MS = 600_000;
/** Waits before each attempt, for a sync that fails outright. */
const FIRST_SYNC_ATTEMPTS_MS = [0, 3_000, 8_000];

function notifyListeners() {
  stateListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      /* ignore */
    }
  });
}

// --- Pure Token & Payment Helpers (exported for UI and unit tests) ---

/**
 * Format raw integer token base units into a human-readable decimal string
 * without floating-point precision loss.
 * Examples (decimals=6): 0n -> "0.00", 12500000n -> "12.50", 1234567n -> "1.234567"
 */
export function formatTokenAmount(
  rawUnits: bigint | string | number,
  decimals: number = USDB_DECIMALS,
  minFractionDigits = 2,
): string {
  if (typeof rawUnits === "number" && !Number.isFinite(rawUnits)) {
    throw new Error("Token amount must be a finite number");
  }
  const value =
    typeof rawUnits === "bigint"
      ? rawUnits
      : BigInt(
          typeof rawUnits === "number" ? Math.trunc(rawUnits) : rawUnits || "0",
        );

  const negative = value < 0n;
  const abs = negative ? -value : value;

  if (decimals <= 0) {
    return `${negative ? "-" : ""}${abs.toString()}`;
  }

  const divisor = 10n ** BigInt(decimals);
  const whole = abs / divisor;
  const fraction = abs % divisor;

  const fullFraction = fraction.toString().padStart(decimals, "0");
  // Trim trailing zeros down to minFractionDigits
  const minDigits = Math.min(Math.max(0, minFractionDigits), decimals);
  let trimmed = fullFraction.replace(/0+$/, "");
  if (trimmed.length < minDigits) {
    trimmed = trimmed.padEnd(minDigits, "0");
  }

  const sign = negative ? "-" : "";
  return trimmed.length > 0
    ? `${sign}${whole.toString()}.${trimmed}`
    : `${sign}${whole.toString()}`;
}

/**
 * Parse a human-readable token decimal string (e.g. "5.25" or ".5") into exact integer
 * base units (bigint) for the given number of decimals.
 */
export function parseTokenAmount(
  amountStr: string,
  decimals: number = USDB_DECIMALS,
): bigint {
  const cleaned = amountStr.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^(\d+(\.\d+)?|\.\d+)$/.test(cleaned)) {
    throw new Error("Please enter a valid positive amount");
  }

  const [rawWhole, fracPart = ""] = cleaned.split(".");
  const wholePart = rawWhole || "0";
  if (fracPart.length > decimals) {
    throw new Error(`Amount can have at most ${decimals} decimal places`);
  }

  const paddedFrac = fracPart.padEnd(decimals, "0");
  const raw = BigInt(`${wholePart}${paddedFrac}`);
  if (raw <= 0n) {
    throw new Error("Amount must be greater than 0");
  }
  return raw;
}

/**
 * Extract USDB token balance from GetInfoResponse.tokenBalances (supports both Map and plain object).
 */
export function extractUsdbBalance(
  tokenBalances:
    | Map<string, TokenBalance>
    | Record<string, TokenBalance>
    | undefined
    | null,
): { raw: bigint; formatted: string; decimals: number } | null {
  if (!tokenBalances) return null;

  let entry: TokenBalance | undefined;
  if (tokenBalances instanceof Map) {
    entry = tokenBalances.get(USDB_TOKEN_IDENTIFIER);
    if (!entry) {
      for (const value of tokenBalances.values()) {
        if (value?.tokenMetadata?.ticker?.toUpperCase() === USDB_LABEL) {
          entry = value;
          break;
        }
      }
    }
  } else if (typeof tokenBalances === "object") {
    entry = tokenBalances[USDB_TOKEN_IDENTIFIER];
    if (!entry) {
      for (const value of Object.values(tokenBalances)) {
        if (value?.tokenMetadata?.ticker?.toUpperCase() === USDB_LABEL) {
          entry = value;
          break;
        }
      }
    }
  }

  if (!entry) return null;

  const decimals = entry.tokenMetadata?.decimals ?? USDB_DECIMALS;
  const raw =
    typeof entry.balance === "bigint"
      ? entry.balance
      : BigInt(entry.balance ?? 0);
  return {
    raw,
    formatted: formatTokenAmount(raw, decimals, 2),
    decimals,
  };
}

/**
 * Extract Lightning/Spark preimage from a Breez SDK 0.29 Payment.
 */
export function extractPaymentPreimage(payment: Payment | undefined): string {
  if (!payment?.details) return "";
  if (
    payment.details.type === "lightning" ||
    payment.details.type === "spark"
  ) {
    return payment.details.htlcDetails?.preimage || "";
  }
  return "";
}

/**
 * Map a Breez SDK 0.29 Payment to our internal SparkPayment representation.
 * Handles BTC (Lightning, Spark, on-chain) and Spark tokens (including USDB).
 */
export function mapSdkPayment(p: Payment): SparkPayment {
  const isIncoming = p.paymentType === "receive";

  let timestamp = Number(p.timestamp || Math.floor(Date.now() / 1000));
  if (timestamp > 4102444800) {
    timestamp = Math.floor(timestamp / 1000);
  }

  const status: SparkPayment["status"] =
    p.status === "completed"
      ? "succeeded"
      : p.status === "failed"
        ? "failed"
        : "pending";

  const details = p.details;
  // Two different things carry conversion data. A payment whose own details
  // have `conversionInfo` IS a conversion step: sats or tokens moving to or
  // from the conversion pool inside your wallet, a swap. A payment with only
  // `conversionDetails` is a real payment to or from someone else that was
  // converted on the way (e.g. a Lightning receive auto-converted to USDB).
  const isSwap = Boolean(
    details && "conversionInfo" in details && details.conversionInfo !== undefined,
  );
  const wasConverted = !isSwap && Boolean(p.conversionDetails?.conversions?.length);
  const autoConversion =
    isSwap &&
    details &&
    "conversionInfo" in details &&
    details.conversionInfo?.type === "amm" &&
    details.conversionInfo.purpose?.type === "autoConversion";
  const swapNote = autoConversion ? "Auto-converted" : "Swap";

  // Token payment (e.g., USDB)
  if (details?.type === "token") {
    const decimals = details.metadata?.decimals ?? USDB_DECIMALS;
    const ticker =
      details.metadata?.ticker ||
      (details.metadata?.identifier === USDB_TOKEN_IDENTIFIER
        ? USDB_LABEL
        : "TOKEN");
    const rawAmount =
      typeof p.amount === "bigint" ? p.amount : BigInt(p.amount ?? 0);
    const formatted = formatTokenAmount(rawAmount, decimals, 2);

    // Only a real memo; the list titles token rows itself (WalletSettings).
    const description = details.invoiceDetails?.description || undefined;

    return {
      id: p.id || details.txHash || String(Date.now()),
      type: isIncoming ? "incoming" : "outgoing",
      amountSats: 0,
      description,
      invoice: details.invoiceDetails?.invoice || undefined,
      txId: details.txHash || undefined,
      createdAt: timestamp,
      status,
      asset: "token",
      tokenIdentifier: details.metadata?.identifier,
      tokenTicker: ticker,
      tokenDecimals: decimals,
      tokenAmountRaw: rawAmount.toString(),
      tokenAmountFormatted: formatted,
      isSwap,
      conversionNote: isSwap
        ? swapNote
        : wasConverted
          ? isIncoming
            ? `Converted from ${ticker}`
            : `Paid with ${ticker}`
          : undefined,
    };
  }

  // BTC / Lightning / Spark / Deposit / Withdraw payment
  const amountSats = Number(p.amount ?? 0n);
  const feesNum = Number(p.fees ?? 0n);
  const feesSats = feesNum > 0 ? feesNum : undefined;

  let description: string | undefined;
  let invoice: string | undefined;
  let preimage: string | undefined;
  let paymentHash: string | undefined;
  let lnAddress: string | undefined;
  let zapRequestJson: string | undefined;
  let txId: string | undefined;
  let onchainAddress: string | undefined;

  if (details?.type === "lightning") {
    description =
      details.lnurlReceiveMetadata?.senderComment ||
      details.lnurlPayInfo?.comment ||
      details.description ||
      undefined;
    invoice = details.invoice || undefined;
    preimage = details.htlcDetails?.preimage;
    paymentHash = details.htlcDetails?.paymentHash;
    lnAddress = details.lnurlPayInfo?.lnAddress || undefined;
    zapRequestJson = details.lnurlReceiveMetadata?.nostrZapRequest;
  } else if (details?.type === "spark") {
    description = details.invoiceDetails?.description || undefined;
    invoice = details.invoiceDetails?.invoice || undefined;
    preimage = details.htlcDetails?.preimage;
    paymentHash = details.htlcDetails?.paymentHash;
  } else if (details?.type === "deposit") {
    description = "On-chain deposit";
    txId = details.txId || undefined;
  } else if (details?.type === "withdraw") {
    description = "On-chain withdrawal";
    txId = details.txId || undefined;
    onchainAddress = details.destinationAddress || undefined;
  }

  return {
    id: p.id || paymentHash || String(Date.now()),
    type: isIncoming ? "incoming" : "outgoing",
    amountSats: Number.isFinite(amountSats) ? amountSats : 0,
    feesSats,
    description,
    invoice,
    preimage,
    paymentHash,
    lnAddress,
    txId,
    onchainAddress,
    createdAt: timestamp,
    status,
    asset: "btc",
    zapRequestJson,
    isSwap,
    conversionNote: isSwap
      ? swapNote
      : wasConverted
        ? isIncoming
          ? `Converted to ${USDB_LABEL}`
          : `Paid with ${USDB_LABEL}`
        : undefined,
  };
}

// --- Public State Accessors ---
export function getSparkState() {
  return {
    balance: _walletBalance,
    usdbBalanceRaw: _usdbBalanceRaw,
    usdbBalanceFormatted: _usdbBalanceFormatted,
    stableBalanceActive: _stableBalanceActive,
    sparkAddress: _sparkAddress,
    initialized: _walletInitialized,
    loading: _sparkLoading,
    lightningAddress: getSparkLightningAddress(),
    recentPayments: _recentPayments,
    syncFailed: _syncFailed,
    historySync: _historySync,
    historyVersion: _historyVersion,
  };
}

export function subscribeToSparkState(listener: StateListener): () => void {
  stateListeners.add(listener);
  return () => stateListeners.delete(listener);
}

// --- Event Callback System ---
type SparkEventCallback = (event: SdkEvent) => void;
const _eventCallbacks: SparkEventCallback[] = [];

export function onSparkEvent(callback: SparkEventCallback): () => void {
  _eventCallbacks.push(callback);
  return () => {
    const index = _eventCallbacks.indexOf(callback);
    if (index > -1) {
      _eventCallbacks.splice(index, 1);
    }
  };
}

/**
 * Initialize the WASM module
 */
async function initWasm(): Promise<void> {
  if (_wasmInitialized) return;

  try {
    const { default: init } = await import("@breeztech/breez-sdk-spark/web");
    await init();
    _wasmInitialized = true;
    console.log("[Spark] WASM module initialized");
  } catch (error) {
    console.error("[Spark] Failed to initialize WASM:", error);
    throw error;
  }
}

/**
 * Helper to add timeout to promises
 */
class SparkTimeoutError extends Error {}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  operation: string,
): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new SparkTimeoutError(`${operation} timed out after ${timeoutMs / 1000}s`),
          ),
        timeoutMs,
      ),
    ),
  ]);
}

function upsertRecentPayment(payment: SparkPayment) {
  const existingIdx = _recentPayments.findIndex((p) => p.id === payment.id);
  if (existingIdx >= 0) {
    const next = [..._recentPayments];
    next[existingIdx] = payment;
    _recentPayments = next;
  } else {
    _recentPayments = [payment, ..._recentPayments].slice(0, 30);
  }
}

/**
 * Set up SDK event listener - CRITICAL: must be called immediately after connect
 */
async function setupEventListener(): Promise<void> {
  if (!_sdkInstance) return;

  const owner = _sdkInstance;
  const listener = {
    onEvent: (event: SdkEvent) => {
      // A last word from a wallet that was closed isn't about this one.
      if (_sdkInstance !== owner) return;
      switch (event.type) {
        case "paymentSucceeded":
        case "paymentPending":
        case "paymentFailed":
        case "paymentMetadataUpdated": {
          const payment = mapSdkPayment(event.payment);
          upsertRecentPayment(payment);
          _historyVersion++;
          if (event.type === "paymentSucceeded") {
            refreshBalanceInternal();
          }
          notifyListeners();
          break;
        }
        case "synced": {
          void markSynced();
          break;
        }
        case "lightningAddressChanged": {
          _lightningAddress =
            event.lightningAddress?.lightningAddress ?? null;
          notifyListeners();
          break;
        }
        case "stableBalanceConversionFailed": {
          console.warn(
            "[Spark] Stable balance conversion failed:",
            event.error,
            event.retryInSecs ? `(retrying in ${event.retryInSecs}s)` : "",
          );
          break;
        }
        default:
          break;
      }

      // Notify external callbacks
      _eventCallbacks.forEach((callback) => {
        try {
          callback(event);
        } catch {
          /* ignore */
        }
      });
    },
  };

  const id = await owner.addEventListener(listener);
  if (_sdkInstance === owner) _eventListenerId = id;
}

/** A full sync the app asked for has finished, payments included. */
async function markHistorySynced(): Promise<void> {
  _historySync = "synced";
  await markSynced();
}

async function markSynced(): Promise<void> {
  _hasSynced = true;
  _syncFailed = false;
  _historyVersion++;
  await Promise.all([refreshBalanceInternal(), refreshUserSettingsInternal()]);
}

/**
 * Sync a wallet this session hasn't synced yet. On a new device its balance is
 * and history are unknown until then, so this keeps trying, and says so if it
 * can't. A sync that finishes after that still counts.
 */
function startFirstSync(): Promise<void> {
  const sdk = _sdkInstance;
  if (!sdk || _historySync === "synced") return Promise.resolve();
  if (_firstSync?.sdk === sdk) return _firstSync.promise;

  _syncFailed = false;
  _historySync = "syncing";
  notifyListeners();
  const waiting = () => _sdkInstance === sdk && _historySync !== "synced";
  const giveUp = () => {
    if (_firstSync !== mine) return;
    _firstSync = null; // the next try starts afresh
    if (!waiting()) return;
    if (!_hasSynced) _syncFailed = true;
    _historySync = "failed";
    notifyListeners();
  };
  // With the balance in, the rest of a long history may take its time.
  const balanceTimer = setTimeout(() => {
    if (!_hasSynced) giveUp();
  }, FIRST_SYNC_MAX_MS);
  const historyTimer = setTimeout(giveUp, HISTORY_SYNC_MAX_MS);
  const run = async () => {
    for (const wait of FIRST_SYNC_ATTEMPTS_MS) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      if (!waiting()) return;
      try {
        await sdk.syncWallet({});
        if (_sdkInstance === sdk) await markHistorySynced();
        return;
      } catch (e) {
        console.warn("[Spark] First sync failed:", e);
      }
    }
  };
  const mine = {
    sdk,
    promise: run().finally(() => {
      clearTimeout(balanceTimer);
      clearTimeout(historyTimer);
      giveUp();
    }),
  };
  _firstSync = mine;
  return mine.promise;
}

/**
 * Internal balance refresh - NEVER use ensureSynced: true (causes 30+ second hangs)
 */
async function refreshBalanceInternal(): Promise<void> {
  const sdk = _sdkInstance;
  if (!sdk) return;
  try {
    const info = await sdk.getInfo({ ensureSynced: false });
    if (_sdkInstance !== sdk) return; // another wallet's by now
    const nextBalance = Number(info.balanceSats ?? 0);
    const usdb = extractUsdbBalance(info.tokenBalances);

    if (Number.isFinite(nextBalance)) {
      if (!(nextBalance === 0 && !usdb && !_hasSynced)) {
        _walletBalance = nextBalance;
      }
    }

    if (usdb) {
      _usdbBalanceRaw = usdb.raw.toString();
      _usdbBalanceFormatted = usdb.formatted;
    } else if (_hasSynced || _stableBalanceActive) {
      _usdbBalanceRaw = "0";
      _usdbBalanceFormatted = "0.00";
    }

    notifyListeners();
  } catch (error) {
    console.error("[Spark] Failed to refresh balance:", error);
    if (_sdkInstance === sdk && _hasSynced && _walletBalance === null) {
      _syncFailed = true;
      notifyListeners();
    }
  }
}

/**
 * Read persisted Spark user settings (e.g., whether USDB Stable Balance is active)
 */
async function refreshUserSettingsInternal(): Promise<void> {
  const sdk = _sdkInstance;
  if (!sdk) return;
  try {
    const settings = await sdk.getUserSettings();
    if (_sdkInstance !== sdk) return;
    _stableBalanceActive = settings.stableBalanceActiveLabel === USDB_LABEL;
    notifyListeners();
  } catch (error) {
    console.debug("[Spark] Could not read user settings:", error);
  }
}

/**
 * Extract lightning address string from SDK response
 */
function extractLightningAddressString(addr: unknown): string | null {
  if (!addr) return null;
  if (typeof addr === "string") return addr;

  if (typeof addr === "object" && addr !== null) {
    const obj = addr as Record<string, unknown>;
    const possibleKeys = [
      "lightningAddress",
      "lightning_address",
      "address",
      "lnAddress",
    ];

    for (const key of possibleKeys) {
      if (typeof obj[key] === "string") return obj[key] as string;
    }

    for (const value of Object.values(obj)) {
      if (typeof value === "string" && value.includes("@")) {
        return value;
      }
    }
  }

  return null;
}

/**
 * Fetch lightning address from SDK
 */
async function fetchLightningAddress(): Promise<void> {
  const sdk = _sdkInstance;
  if (!sdk) return;

  try {
    const addr = await sdk.getLightningAddress();
    if (_sdkInstance !== sdk) return;
    const address = extractLightningAddressString(addr);
    if (address) {
      _lightningAddress = address;
      notifyListeners();
      console.log("[Spark] Lightning address:", address);
    }
  } catch (error) {
    console.debug("[Spark] No lightning address available:", error);
  }
}

/**
 * Goes up when the wallet in use should be left alone by anything that started
 * before: signing out, disconnecting, or opening another wallet. Opening one
 * waits on the signer and the network, so it checks this after each wait.
 */
let _session = 0;
/** The wallet being opened. Two that overlapped would leave one running unseen. */
let _opening: { pubkey: string; walletId: string; promise: Promise<boolean> } | null = null;
/** The last SDK being shut down: the next one uses the same storage. */
let _closing: Promise<void> = Promise.resolve();

const assertSession = (session: number): void => {
  if (session !== _session) throw new Error("The wallet was closed before it opened.");
};

/**
 * Initialize the Breez SDK (v0.29.x with USDB Stable Balance support) and connect the wallet
 * @param pubkey User's Nostr public key
 * @param mnemonic BIP39 mnemonic
 * @param apiKey Breez API key
 */
export async function initializeSdk(
  pubkey: string,
  mnemonic: string,
  apiKey: string,
  /** When the caller started, if it waited for something first. */
  startedIn: number = _session,
): Promise<boolean> {
  assertSession(startedIn);
  const walletId = getSparkWalletId(mnemonic);
  if (_opening?.pubkey === pubkey && _opening.walletId === walletId) return _opening.promise;
  if (!_opening && _currentPubkey === pubkey && _currentWalletId === walletId && _sdkInstance) {
    console.log("[Spark] SDK already initialized for this wallet");
    return true;
  }

  const session = ++_session;
  const promise = openSdk(session, pubkey, walletId, mnemonic, apiKey).finally(() => {
    if (_opening?.promise === promise) _opening = null;
  });
  _opening = { pubkey, walletId, promise };
  return promise;
}

async function openSdk(
  session: number,
  pubkey: string,
  walletId: string,
  mnemonic: string,
  apiKey: string,
): Promise<boolean> {
  try {
    _sparkLoading = true;
    notifyListeners();

    await closeSdk();
    await initWasm();
    assertSession(session);

    const { defaultConfig, SdkBuilder } =
      await import("@breeztech/breez-sdk-spark/web");

    const config = defaultConfig("mainnet");
    config.apiKey = apiKey;
    config.privateEnabledDefault = true;
    // Configure USDB Stable Balance support. Omit defaultActiveLabel so existing
    // BTC wallets stay in sats unless the user opts into USDB via Wallet Settings
    // (persisted user settings automatically take precedence across restarts).
    config.stableBalanceConfig = {
      tokens: [
        {
          label: USDB_LABEL,
          tokenIdentifier: USDB_TOKEN_IDENTIFIER,
        },
      ],
    };

    const cleanMnemonic = mnemonic.trim().toLowerCase().replace(/\s+/g, " ");

    let builder = SdkBuilder.new(config, {
      type: "mnemonic",
      mnemonic: cleanMnemonic,
    });
    builder = await builder.withDefaultStorage("wordswithzaps-spark");
    assertSession(session);
    const building = builder.build();
    try {
      const sdk = await withTimeout(building, 15000, "SDK connect");
      assertSession(session);
      _sdkInstance = sdk;
    } catch (err) {
      // The build keeps going after the timeout; shut it down if it finishes
      // so it doesn't run on unreferenced.
      building.then((sdk) => sdk.disconnect()).catch(() => {});
      throw err;
    }

    _currentPubkey = pubkey;
    _currentWalletId = walletId;

    // CRITICAL: Set up event listener immediately after connect
    await setupEventListener();

    // Load cached user settings & balance immediately without blocking on full sync
    await Promise.all([
      refreshUserSettingsInternal(),
      refreshBalanceInternal(),
    ]);
    assertSession(session);

    _walletInitialized = true;
    console.log("[Spark] SDK initialized, starting background sync...");
    notifyListeners();

    // Background sync - don't await
    void startFirstSync();

    // Fetch lightning address in background
    fetchLightningAddress().catch(() => {});

    return true;
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error("[Spark] Failed to initialize SDK:", errorMessage, error);
    // Closed meanwhile, or another wallet took its place: that one's state stays.
    if (session !== _session) throw error;
    _walletInitialized = false;
    // If setup failed after connecting, disconnect rather than orphan the SDK.
    const orphan = _sdkInstance;
    _sdkInstance = null;
    orphan?.disconnect().catch(() => {});
    _currentPubkey = null;
    _currentWalletId = null;
    notifyListeners();
    throw new Error(`Spark SDK initialization failed: ${errorMessage}`);
  } finally {
    if (session === _session) {
      _sparkLoading = false;
      notifyListeners();
    }
  }
}

/**
 * Create a new wallet with generated mnemonic. Refuses when one is saved.
 */
export async function createAndConnectWallet(
  pubkey: string,
  apiKey: string,
): Promise<string> {
  assertNoSavedMnemonic(pubkey);
  const session = _session;
  const { generateMnemonic } = await getBip39();
  const newMnemonic = generateMnemonic(128); // 12 words

  await saveMnemonic(pubkey, newMnemonic);
  setOwnAddress(pubkey, null);
  setBackupConfirmed(pubkey, false);

  try {
    await initializeSdk(pubkey, newMnemonic, apiKey, session);
  } catch (error) {
    deleteMnemonic(pubkey);
    throw error;
  }

  return newMnemonic;
}

/**
 * Connect wallet using stored mnemonic. Throws SignerReadError when the signer
 * didn't return it; the saved phrase stays, whatever the signer said.
 */
export async function connectWallet(
  pubkey: string,
  apiKey: string,
): Promise<boolean> {
  const session = _session;
  const mnemonic = await loadMnemonic(pubkey);
  if (!mnemonic && !hasMnemonic(pubkey)) {
    console.warn("[Spark] No mnemonic found in local storage for this pubkey");
    return false;
  }
  if (!mnemonic || !looksLikePhrase(mnemonic)) {
    throw new SignerReadError("Your saved Spark wallet couldn't be read. Try again.");
  }

  // Asked for twice, and the other one got there first.
  const same =
    _currentPubkey === pubkey || _opening?.pubkey === pubkey ? _session : session;
  await initializeSdk(pubkey, mnemonic, apiKey, same);
  return true;
}

/**
 * Import existing mnemonic and connect. Refuses when one is already saved.
 */
export async function importAndConnectWallet(
  pubkey: string,
  mnemonic: string,
  apiKey: string,
  /** The same mnemonic already encrypted to the user, to skip a signer request. */
  ciphertext?: string,
): Promise<boolean> {
  if (!looksLikePhrase(mnemonic)) {
    throw new Error("Invalid mnemonic phrase");
  }
  assertNoSavedMnemonic(pubkey);
  const session = _session;

  if (ciphertext) saveMnemonicCiphertext(pubkey, ciphertext);
  else await saveMnemonic(pubkey, mnemonic);
  // It may belong to another wallet.
  setOwnAddress(pubkey, null);

  try {
    await initializeSdk(pubkey, mnemonic, apiKey, session);
  } catch (error) {
    // One from an online backup stays saved, so it can be tried again without
    // another signer request.
    if (!ciphertext) deleteMnemonic(pubkey);
    throw error;
  }

  return true;
}

/**
 * Disconnect wallet, and stop one that's still opening
 */
export async function disconnectWallet(): Promise<void> {
  _session++;
  _opening = null;
  _sparkLoading = false;
  await closeSdk();
}

async function closeSdk(): Promise<void> {
  const sdk = _sdkInstance;
  const listenerId = _eventListenerId;
  _sdkInstance = null;
  _eventListenerId = null;
  _currentPubkey = null;
  _currentWalletId = null;
  _walletBalance = null;
  _usdbBalanceRaw = null;
  _usdbBalanceFormatted = null;
  _stableBalanceActive = false;
  _sparkAddress = null;
  _walletInitialized = false;
  _lightningAddress = null;
  _recentPayments = [];
  _hasSynced = false;
  _syncFailed = false;
  _historySync = "syncing";
  _historyVersion++;
  _firstSync = null;
  notifyListeners();

  if (sdk) {
    const before = _closing;
    _closing = (async () => {
      await before;
      if (listenerId) await sdk.removeEventListener(listenerId).catch(() => {});
      await sdk.disconnect().catch(() => {});
    })();
  }
  await _closing;
}

/**
 * Check if wallet is initialized
 */
export function isSparkInitialized(): boolean {
  return _walletInitialized && _sdkInstance !== null;
}

/**
 * Get whether Stable Balance (USDB) is currently enabled
 */
export function isStableBalanceEnabled(): boolean {
  return _stableBalanceActive;
}

/**
 * Refresh Stable Balance / user settings from SDK
 */
export async function refreshSparkUserSettings(): Promise<boolean> {
  await refreshUserSettingsInternal();
  return _stableBalanceActive;
}

/**
 * Enable or disable USDB Stable Balance mode.
 * When enabled, incoming payments automatically convert to USDB and outgoing
 * BTC/Lightning payments automatically convert from USDB if sats are insufficient.
 * When disabled, the SDK converts USDB back to sats.
 */
export async function setStableBalanceEnabled(
  enabled: boolean,
): Promise<boolean> {
  if (!_sdkInstance) throw new Error("Spark SDK not initialized");

  try {
    _sparkLoading = true;
    notifyListeners();

    await withTimeout(
      _sdkInstance.updateUserSettings({
        stableBalanceActiveLabel: enabled
          ? { type: "set", label: USDB_LABEL }
          : { type: "unset" },
      }),
      20000,
      "Update Stable Balance setting",
    );

    await refreshUserSettingsInternal();
    await refreshBalanceInternal();
    return _stableBalanceActive;
  } catch (error) {
    console.error("[Spark] Failed to update Stable Balance setting:", error);
    throw error;
  } finally {
    _sparkLoading = false;
    notifyListeners();
  }
}

/**
 * Get current balance (sats) and refresh USDB token balance
 * @param forceSync If true, waits for wallet sync before returning balance
 */
export async function getSparkBalance(
  forceSync = false,
): Promise<number | null> {
  if (!_sdkInstance) throw new Error("Spark SDK not initialized");

  if (forceSync) {
    try {
      console.log("[Spark] Force syncing wallet...");
      await withTimeout<unknown>(
        _historySync === "synced" ? _sdkInstance.syncWallet({}) : startFirstSync(),
        10000,
        "Force sync",
      );
      _historyVersion++;
      console.log("[Spark] Sync complete");
    } catch (e) {
      console.warn("[Spark] Force sync failed/timed out:", e);
    }
  }

  await refreshBalanceInternal();
  return _walletBalance ?? null;
}

export interface SendSparkPaymentOptions {
  /** Spark token identifier (e.g. USDB_TOKEN_IDENTIFIER) when sending tokens */
  tokenIdentifier?: string;
  /** Exact raw token base units (bigint) when sending tokens */
  tokenAmountUnits?: bigint;
  /** Optional inline conversion options (e.g. toBitcoin / fromBitcoin) */
  conversionOptions?: ConversionOptions;
}

export interface ParsedSparkInputSummary {
  type:
    | "sparkAddress"
    | "sparkInvoice"
    | "lightningAddress"
    | "lnurlPay"
    | "bolt11Invoice"
    | "bitcoinAddress"
    | "other";
  hasEmbeddedAmount: boolean;
  isUsdb: boolean;
  formattedAmount?: string;
}

/**
 * Parse a payment string with the Breez SDK so the UI can accurately distinguish
 * plain Spark addresses from USDB/BTC Spark invoices (both are bech32m spark1.../sp1...).
 */
export async function parseSparkPaymentInput(
  input: string,
): Promise<ParsedSparkInputSummary | null> {
  if (!_sdkInstance) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    const parsed = await _sdkInstance.parse(trimmed);
    if (parsed.type === "sparkAddress") {
      return { type: "sparkAddress", hasEmbeddedAmount: false, isUsdb: false };
    }
    if (parsed.type === "sparkInvoice") {
      const isUsdb = parsed.tokenIdentifier === USDB_TOKEN_IDENTIFIER;
      const hasEmbeddedAmount =
        parsed.amount !== undefined && BigInt(parsed.amount) > 0n;
      const formattedAmount = hasEmbeddedAmount
        ? isUsdb
          ? `$${formatTokenAmount(parsed.amount!, USDB_DECIMALS, 2)} USDB`
          : `${Number(parsed.amount!).toLocaleString()} sats`
        : undefined;
      return {
        type: "sparkInvoice",
        hasEmbeddedAmount,
        isUsdb,
        formattedAmount,
      };
    }
    if (parsed.type === "lightningAddress") {
      return {
        type: "lightningAddress",
        hasEmbeddedAmount: false,
        isUsdb: false,
      };
    }
    if (parsed.type === "lnurlPay") {
      return { type: "lnurlPay", hasEmbeddedAmount: false, isUsdb: false };
    }
    if (parsed.type === "bolt11Invoice") {
      const hasEmbeddedAmount =
        parsed.amountMsat !== undefined && Number(parsed.amountMsat) > 0;
      const formattedAmount = hasEmbeddedAmount
        ? `${Math.ceil(Number(parsed.amountMsat) / 1000).toLocaleString()} sats`
        : undefined;
      return {
        type: "bolt11Invoice",
        hasEmbeddedAmount,
        isUsdb: false,
        formattedAmount,
      };
    }
    if (parsed.type === "bitcoinAddress") {
      return { type: "bitcoinAddress", hasEmbeddedAmount: false, isUsdb: false };
    }
    return { type: "other", hasEmbeddedAmount: false, isUsdb: false };
  } catch {
    return null;
  }
}

/** How long to wait for a Lightning payment that's on its way. */
const PENDING_WAIT_MS = 15000;
const PENDING_CHECK_MS = 1000;

/**
 * Send a prepared payment and wait to learn how it went. The SDK returns
 * Lightning payments while they're still pending, and one that times out here
 * keeps going, so neither is reported as sent or failed until it is.
 */
async function sendAndSettle(
  send: () => Promise<{ payment: Payment }>,
  invoice: string | undefined,
  timeoutMs: number,
): Promise<{ preimage: string }> {
  const sdk = _sdkInstance;
  if (!sdk) throw new Error("Spark SDK not initialized");

  let payment: Payment;
  try {
    payment = (await withTimeout(send(), timeoutMs, "Payment")).payment;
  } catch (err) {
    const outcome = await paymentInHistory(invoice, async () =>
      (await sdk.listPayments({ typeFilter: ["send"], limit: 20 })).payments.map(mapSdkPayment),
    );
    if (outcome.status === "succeeded") return { preimage: outcome.preimage };
    if (outcome.status === "pending") throw new PaymentUnconfirmedError();
    if (!(err instanceof SparkTimeoutError)) throw err;
    throw outcome.status === "failed" ? new Error(PAYMENT_FAILED) : new PaymentUnconfirmedError();
  }

  // On-chain and token payments stay pending long after they're sent.
  const giveUpAt = Date.now() + PENDING_WAIT_MS;
  while (payment?.status === "pending" && payment.method === "lightning") {
    if (Date.now() >= giveUpAt) throw new PaymentUnconfirmedError();
    await new Promise((next) => setTimeout(next, PENDING_CHECK_MS));
    const paymentId = payment.id;
    const latest = await withTimeout(sdk.getPayment({ paymentId }), 5000, "Payment check").catch(
      () => null,
    );
    if (latest) payment = latest.payment;
  }
  if (payment?.status === "failed") throw new Error(PAYMENT_FAILED);
  return { preimage: extractPaymentPreimage(payment) };
}

/**
 * Send payment to BOLT11 invoice, LNURL, Lightning address, Spark address,
 * Spark invoice (BTC or USDB), or Bitcoin address.
 */
export async function sendSparkPayment(
  destination: string,
  amountSats?: number,
  comment?: string,
  options?: SendSparkPaymentOptions,
): Promise<{ preimage: string }> {
  const sdk = _sdkInstance;
  if (!sdk) throw new Error("Spark SDK not initialized");
  /** Preparing takes a moment. Signing out meanwhile calls it off. */
  const assertOpen = () => {
    if (_sdkInstance !== sdk) throw new Error("Your wallet was closed. No sats were sent.");
  };

  const trimmed = destination.trim();
  const validAmountSats =
    amountSats !== undefined && Number.isFinite(amountSats) && amountSats > 0
      ? amountSats
      : undefined;

  try {
    _sparkLoading = true;
    notifyListeners();

    const parsedInput = await sdk.parse(trimmed);
    const usdbBalanceUnits =
      _usdbBalanceRaw && /^-?\d+$/.test(_usdbBalanceRaw)
        ? BigInt(_usdbBalanceRaw)
        : 0n;
    const hasUsdb = usdbBalanceUnits > 0n;

    const isTokenPayment =
      Boolean(options?.tokenIdentifier) ||
      (parsedInput.type === "sparkInvoice" &&
        Boolean(parsedInput.tokenIdentifier));

    // Derive required BTC sats from either explicit amountSats or invoice-embedded amount
    let requiredBtcSats = validAmountSats;
    if (requiredBtcSats === undefined && !isTokenPayment) {
      if (parsedInput.type === "bolt11Invoice" && parsedInput.amountMsat) {
        const msat = Number(parsedInput.amountMsat);
        if (Number.isFinite(msat) && msat > 0) {
          requiredBtcSats = Math.ceil(msat / 1000);
        }
      } else if (
        parsedInput.type === "sparkInvoice" &&
        !parsedInput.tokenIdentifier &&
        parsedInput.amount
      ) {
        const sats = Number(parsedInput.amount);
        if (Number.isFinite(sats) && sats > 0) {
          requiredBtcSats = sats;
        }
      }
    }

    const needsInlineUsdbToBtc =
      !options?.conversionOptions &&
      !isTokenPayment &&
      !_stableBalanceActive &&
      hasUsdb &&
      _walletBalance !== null &&
      requiredBtcSats !== undefined &&
      _walletBalance < requiredBtcSats;

    const effectiveConversionOptions: ConversionOptions | undefined =
      options?.conversionOptions ??
      (needsInlineUsdbToBtc
        ? {
            conversionType: {
              type: "toBitcoin",
              fromTokenIdentifier: USDB_TOKEN_IDENTIFIER,
            },
          }
        : undefined);

    // Handle Lightning address / LNURL-pay
    if (
      parsedInput.type === "lightningAddress" ||
      parsedInput.type === "lnurlPay"
    ) {
      if (validAmountSats === undefined) {
        throw new Error("Amount is required for Lightning address payments");
      }

      const paymentTimeoutMs =
        _stableBalanceActive || effectiveConversionOptions ? 35000 : 20000;

      const payRequest =
        parsedInput.type === "lightningAddress"
          ? parsedInput.payRequest
          : parsedInput;

      const prepareReq: PrepareLnurlPayRequest = {
        payRequest,
        amount: BigInt(Math.round(validAmountSats)),
        // A longer one than their service takes would stop the payment.
        ...(comment && payRequest.commentAllowed > 0
          ? { comment: comment.slice(0, payRequest.commentAllowed) }
          : {}),
        ...(effectiveConversionOptions
          ? { conversionOptions: effectiveConversionOptions }
          : {}),
      };

      const prepareResponse = await withTimeout(
        sdk.prepareLnurlPay(prepareReq),
        20000,
        "Prepare LNURL payment",
      );
      // Their service writes the invoice, so it must be for what was asked.
      const invoice = prepareResponse.invoiceDetails?.invoice?.bolt11;
      const askedMsats = invoice ? extractBolt11AmountMsats(invoice) : undefined;
      if (askedMsats !== undefined && askedMsats !== Math.round(validAmountSats) * 1000) {
        throw new Error(
          `Their wallet asked for ${askedMsats / 1000} sats, not ${Math.round(validAmountSats)}. No sats were sent.`,
        );
      }

      assertOpen();
      const result = await sendAndSettle(
        () => sdk.lnurlPay({ prepareResponse }),
        invoice,
        paymentTimeoutMs,
      );

      await refreshBalanceInternal();
      return result;
    }

    // Handle BOLT11 invoice, Spark address, Spark invoice (BTC or USDB), Bitcoin address
    const amountBigInt =
      options?.tokenAmountUnits !== undefined
        ? options.tokenAmountUnits
        : validAmountSats !== undefined
          ? BigInt(Math.round(validAmountSats))
          : undefined;

    // If paying a USDB Spark invoice or USDB transfer with insufficient USDB but with BTC, convert fromBitcoin
    let sendConversionOptions = effectiveConversionOptions;
    const isUsdbTransfer =
      options?.tokenIdentifier === USDB_TOKEN_IDENTIFIER ||
      (parsedInput.type === "sparkInvoice" &&
        parsedInput.tokenIdentifier === USDB_TOKEN_IDENTIFIER);
    const requiredUsdbUnits =
      options?.tokenAmountUnits ??
      (parsedInput.type === "sparkInvoice" && parsedInput.amount !== undefined
        ? BigInt(parsedInput.amount)
        : undefined);
    const insufficientUsdb =
      requiredUsdbUnits !== undefined
        ? usdbBalanceUnits < requiredUsdbUnits
        : !hasUsdb;

    if (
      !sendConversionOptions &&
      isUsdbTransfer &&
      insufficientUsdb &&
      (_walletBalance ?? 0) > 0
    ) {
      sendConversionOptions = {
        conversionType: { type: "fromBitcoin" },
      };
    }

    const paymentTimeoutMs =
      _stableBalanceActive || sendConversionOptions ? 35000 : 20000;

    const prepareRequest: PrepareSendPaymentRequest = {
      paymentRequest: { type: "input", input: trimmed },
      ...(amountBigInt !== undefined ? { amount: amountBigInt } : {}),
      ...(options?.tokenIdentifier
        ? { tokenIdentifier: options.tokenIdentifier }
        : {}),
      ...(sendConversionOptions
        ? { conversionOptions: sendConversionOptions }
        : {}),
    };

    const prepareResponse = await withTimeout(
      sdk.prepareSendPayment(prepareRequest),
      20000,
      "Prepare payment",
    );

    assertOpen();
    const result = await sendAndSettle(
      () => sdk.sendPayment({ prepareResponse }),
      trimmed,
      paymentTimeoutMs,
    );

    await refreshBalanceInternal();
    return result;
  } catch (error) {
    console.error("[Spark] Payment failed:", error);
    throw error;
  } finally {
    _sparkLoading = false;
    notifyListeners();
  }
}

/**
 * Create BOLT11 invoice to receive BTC (or auto-convert to USDB when Stable Balance is enabled)
 */
export async function createSparkInvoice(
  amountSats: number,
  description?: string,
): Promise<{ invoice: string; paymentHash?: string }> {
  if (!_sdkInstance) throw new Error("Spark SDK not initialized");

  try {
    _sparkLoading = true;
    notifyListeners();

    const response = await withTimeout(
      _sdkInstance.receivePayment({
        paymentMethod: {
          type: "bolt11Invoice",
          amountSats: Math.round(amountSats),
          description: description || "Words With Zaps payment",
        },
      }),
      20000,
      "Create invoice",
    );

    const invoice = response?.paymentRequest;
    if (!invoice) {
      throw new Error("SDK did not return an invoice");
    }

    return { invoice };
  } catch (error) {
    console.error("[Spark] Failed to create invoice:", error);
    throw error;
  } finally {
    _sparkLoading = false;
    notifyListeners();
  }
}

/**
 * Get this wallet's static Spark address (can receive BTC and USDB directly with 0 fee)
 */
export async function getSparkAddress(): Promise<string> {
  if (_sparkAddress) return _sparkAddress;
  if (!_sdkInstance) throw new Error("Spark SDK not initialized");

  const response = await withTimeout(
    _sdkInstance.receivePayment({
      paymentMethod: { type: "sparkAddress" },
    }),
    15000,
    "Get Spark address",
  );

  const address = response?.paymentRequest;
  if (!address) {
    throw new Error("SDK did not return a Spark address");
  }

  _sparkAddress = address;
  notifyListeners();
  return address;
}

/**
 * Create a Spark invoice denominated in USDB
 */
export async function createSparkUsdbInvoice(
  amountUsdb?: string,
  description?: string,
): Promise<{ invoice: string }> {
  if (!_sdkInstance) throw new Error("Spark SDK not initialized");

  try {
    _sparkLoading = true;
    notifyListeners();

    const amount =
      amountUsdb && amountUsdb.trim()
        ? parseTokenAmount(amountUsdb, USDB_DECIMALS)
        : undefined;

    const response = await withTimeout(
      _sdkInstance.receivePayment({
        paymentMethod: {
          type: "sparkInvoice",
          tokenIdentifier: USDB_TOKEN_IDENTIFIER,
          ...(amount !== undefined ? { amount } : {}),
          description: description || "Words With Zaps USDB payment",
        },
      }),
      20000,
      "Create USDB invoice",
    );

    const invoice = response?.paymentRequest;
    if (!invoice) {
      throw new Error("SDK did not return a USDB invoice");
    }

    return { invoice };
  } catch (error) {
    console.error("[Spark] Failed to create USDB invoice:", error);
    throw error;
  } finally {
    _sparkLoading = false;
    notifyListeners();
  }
}

/**
 * Get Lightning address for this wallet
 */
export function getSparkLightningAddress(): string | null {
  return getSparkOwnAddress() ?? _lightningAddress;
}

/** The player's own address for this wallet, rather than a Breez one. */
export function getSparkOwnAddress(): string | null {
  return _currentPubkey ? getOwnAddress(_currentPubkey) : null;
}

/** Use an address that already pays this wallet, or null to stop using it. */
export function setSparkOwnAddress(address: string | null): void {
  if (!_currentPubkey) throw new Error("Connect your Spark wallet first");
  const own = address?.trim().toLowerCase() || null;
  if (own && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(own)) {
    throw new Error("That doesn't look like a Lightning address");
  }
  setOwnAddress(_currentPubkey, own);
  notifyListeners();
}

/**
 * Fetch lightning address from SDK (force refresh)
 * Returns the address or null if not registered
 */
export async function refreshSparkLightningAddress(): Promise<string | null> {
  if (!_sdkInstance) return null;

  try {
    const addr = await _sdkInstance.getLightningAddress();
    const address = extractLightningAddressString(addr);
    _lightningAddress = address;
    notifyListeners();
    return getSparkLightningAddress();
  } catch (error) {
    console.debug("[Spark] No lightning address available:", error);
    _lightningAddress = null;
    notifyListeners();
    return getSparkLightningAddress();
  }
}

/**
 * Check if a @breez.tips username is available
 */
export async function checkLightningAddressAvailable(
  username: string,
): Promise<boolean> {
  if (!_sdkInstance) throw new Error("Spark SDK not initialized");

  try {
    return await _sdkInstance.checkLightningAddressAvailable({ username });
  } catch (error) {
    console.error(
      "[Spark] Failed to check lightning address availability:",
      error,
    );
    throw error;
  }
}

/**
 * Register a @breez.tips lightning address
 */
export async function registerLightningAddress(
  username: string,
  description?: string,
): Promise<string> {
  if (!_sdkInstance) throw new Error("Spark SDK not initialized");

  try {
    _sparkLoading = true;
    notifyListeners();

    const result = await _sdkInstance.registerLightningAddress({
      username,
      description: description || "Words With Zaps wallet",
    });

    const address = extractLightningAddressString(result);
    if (address) {
      _lightningAddress = address;
      if (_currentPubkey) setOwnAddress(_currentPubkey, null);
      notifyListeners();
    }

    return address || `${username}@breez.tips`;
  } catch (error) {
    console.error("[Spark] Failed to register lightning address:", error);
    throw error;
  } finally {
    _sparkLoading = false;
    notifyListeners();
  }
}

/**
 * Delete the registered @breez.tips lightning address
 */
export async function deleteLightningAddress(): Promise<void> {
  if (!_sdkInstance) throw new Error("Spark SDK not initialized");

  try {
    _sparkLoading = true;
    notifyListeners();

    await _sdkInstance.deleteLightningAddress();
    _lightningAddress = null;
    notifyListeners();
    console.log("[Spark] Lightning address deleted");
  } catch (error) {
    console.error("[Spark] Failed to delete lightning address:", error);
    throw error;
  } finally {
    _sparkLoading = false;
    notifyListeners();
  }
}

/**
 * List recent payments (both BTC and Spark tokens like USDB). Throws when they
 * can't be read, so that never looks like an empty history.
 */
export async function listSparkPayments(
  options: { limit?: number; offset?: number } = {},
): Promise<SparkPayment[]> {
  if (!_sdkInstance) throw new Error("Spark SDK not initialized");

  try {
    const response = await withTimeout(
      _sdkInstance.listPayments({
        limit: options.limit || 20,
        offset: options.offset || 0,
      }),
      10000,
      "listPayments",
    );

    return (response?.payments || []).map(mapSdkPayment);
  } catch (error) {
    console.error("[Spark] Failed to list payments:", error);
    throw error;
  }
}

/** The open wallet's ID, as online backups name it. */
export function getOpenSparkWalletId(): string | null {
  return _sdkInstance ? _currentWalletId : null;
}

/**
 * Check if mnemonic exists for pubkey
 */
export function hasSparkMnemonic(pubkey: string): boolean {
  return hasMnemonic(pubkey);
}

/**
 * Delete mnemonic for pubkey
 */
export function deleteSparkMnemonic(pubkey: string): void {
  deleteMnemonic(pubkey);
}

export default {
  USDB_TOKEN_IDENTIFIER,
  USDB_LABEL,
  USDB_DECIMALS,
  formatTokenAmount,
  parseTokenAmount,
  extractUsdbBalance,
  extractPaymentPreimage,
  mapSdkPayment,
  initializeSdk,
  createAndConnectWallet,
  connectWallet,
  importAndConnectWallet,
  disconnectWallet,
  isSparkInitialized,
  isStableBalanceEnabled,
  refreshSparkUserSettings,
  setStableBalanceEnabled,
  getSparkBalance,
  sendSparkPayment,
  createSparkInvoice,
  getSparkAddress,
  createSparkUsdbInvoice,
  getSparkLightningAddress,
  refreshSparkLightningAddress,
  checkLightningAddressAvailable,
  registerLightningAddress,
  deleteLightningAddress,
  listSparkPayments,
  hasSparkMnemonic,
  deleteSparkMnemonic,
  getSparkState,
  subscribeToSparkState,
  onSparkEvent,
};
