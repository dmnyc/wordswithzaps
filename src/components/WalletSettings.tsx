import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useWallet } from "../hooks/useWallet";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import UserAvatar from "./UserAvatar";
import { WalletKind, type Transaction } from "../types/wallet";
import {
  backupSparkToNostr,
  listSparkBackups,
  restoreSparkBackup,
  deleteSparkBackupFromNostr,
  type SparkBackupEntry,
} from "../wallet/spark/backup";
import {
  backupNwcToNostr,
  listNwcBackups,
  checkOwnNwcBackupStatus,
  deleteNwcBackupFromNostr,
  loadNwcUri,
  isValidNwcUri,
  getActiveNwcUri,
  type NwcBackupItem,
} from "../wallet/nwc";
import {
  getSparkLightningAddress,
  checkLightningAddressAvailable,
  registerLightningAddress,
  deleteLightningAddress,
  refreshSparkLightningAddress,
  formatTokenAmount,
  parseTokenAmount,
  parseSparkPaymentInput,
  USDB_DECIMALS,
  type ParsedSparkInputSummary,
} from "../wallet/spark";
import { loadMnemonic } from "../wallet/spark/storage";
import { getTransactionHistory } from "../wallet/walletManager";
import { getCurrentUser } from "../nostr/client";
import { fetchProfile, updateProfileLightningAddress } from "../nostr/profiles";
import {
  SparkLogo,
  NwcLogo,
  BitcoinConnectLogo,
} from "./icons/WalletIcons";
import { QRCodeSVG } from "qrcode.react";
import { TbRefresh } from "react-icons/tb";
import {
  sendPayment,
  createInvoice,
  createUsdbInvoice,
  getSparkReceiveAddress,
} from "../wallet/walletManager";
import "./WalletSettings.css";
import Shimmer from "./motion/Shimmer";
import ZapKindBadge from "./ZapKindBadge";
import { opponentsOf, zapKindOf } from "../utils/zapKind";

interface WalletSettingsProps {
  onClose: () => void;
  onToast?: (message: string, tone?: "success" | "error" | "info") => void;
}

type ViewState =
  | "main"
  | "spark-options"
  | "spark-restore-phrase"
  | "nwc-options"
  | "backup"
  | "transactions"
  | "lightning-address"
  | "funds";

interface WalletOptionCardProps {
  icon: React.ReactNode;
  iconClass: string;
  title: string;
  subtitle: string;
  /** A short tag beside the title, e.g. "Best for new users". */
  badge?: string;
  onClick: () => void;
  disabled?: boolean;
}

function WalletOptionCard({
  icon,
  iconClass,
  title,
  subtitle,
  badge,
  onClick,
  disabled,
}: WalletOptionCardProps) {
  return (
    <button
      className={`wallet-option${badge ? " featured" : ""}`}
      onClick={onClick}
      disabled={disabled}
      type="button"
    >
      <div className={`wallet-option-icon ${iconClass}`}>{icon}</div>
      <div className="wallet-option-text">
        <span className="wallet-option-title">
          {title}
          {badge && <span className="wallet-option-badge">{badge}</span>}
        </span>
        <span className="wallet-option-subtitle">{subtitle}</span>
      </div>
    </button>
  );
}

/** "Dec 8, 4:08 PM", with the year only when it isn't this year. */
function formatTxTime(timestamp: number): string {
  const when = new Date(timestamp * 1000);
  return when.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    ...(when.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}),
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * A token amount for the list: USDB in dollars and cents ("$1.96"), other
 * tokens as formatted. The exact amount goes in the tooltip.
 */
function formatTokenTx(tx: {
  tokenTicker?: string;
  tokenAmountRaw?: string;
  tokenDecimals?: number;
  tokenAmountFormatted?: string;
}): string {
  if (tx.tokenTicker === "USDB" && tx.tokenAmountRaw && tx.tokenDecimals !== undefined) {
    const value = Math.abs(Number(tx.tokenAmountRaw)) / 10 ** tx.tokenDecimals;
    if (value > 0 && value < 0.005) return "<$0.01";
    return value.toLocaleString(undefined, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  return tx.tokenAmountFormatted ?? "";
}

/** Shown while the relays are searched for a wallet backup. */
function BackupSearchStatus({ detail }: { detail: string }) {
  return (
    <div className="backup-search" role="status">
      <span className="backup-search-spinner" aria-hidden="true" />
      <span className="backup-search-text">
        <span className="backup-search-title">Looking for a saved wallet…</span>
        <span className="backup-search-detail">{detail}</span>
      </span>
    </div>
  );
}

type FundsSubView = "main" | "receive" | "send";
type ReceiveAssetTab = "btc" | "usdb";
type SendAssetChoice = "btc" | "usdb";

const RECEIVE_PRESET_AMOUNTS = [1000, 5000, 10000, 21000];
const RECEIVE_USDB_PRESETS = ["1", "5", "10", "25"];

function hasPositiveRawAmount(raw?: string | null): boolean {
  if (!raw || !/^-?\d+$/.test(raw)) return false;
  try {
    return BigInt(raw) > 0n;
  } catch {
    return false;
  }
}

interface FundsViewProps {
  balance?: number;
  usdbBalanceFormatted?: string | null;
  usdbBalanceRaw?: string | null;
  stableBalanceActive?: boolean;
  isSparkWallet?: boolean;
  lightningAddress?: string | null;
  initialSubView?: FundsSubView;
  hideSend?: boolean;
  hideReceive?: boolean;
  title?: string;
  onBack: () => void;
  onBalanceChange?: () => void;
  onToast?: (message: string, tone?: "success" | "error" | "info") => void;
}

function FundsView({
  balance,
  usdbBalanceFormatted,
  usdbBalanceRaw,
  stableBalanceActive = false,
  isSparkWallet = false,
  lightningAddress,
  initialSubView = "main",
  hideSend = false,
  hideReceive = false,
  title = "Manage Funds",
  onBack,
  onBalanceChange,
  onToast,
}: FundsViewProps) {
  const [subView, setSubView] = useState<FundsSubView>(initialSubView);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Receive state
  const [receiveAsset, setReceiveAsset] = useState<ReceiveAssetTab>("btc");
  const [receiveAmount, setReceiveAmount] = useState("");
  const [selectedPreset, setSelectedPreset] = useState<
    number | "custom" | null
  >(null);
  const [receiveUsdbAmount, setReceiveUsdbAmount] = useState("");
  const [selectedUsdbPreset, setSelectedUsdbPreset] = useState<string | null>(
    null,
  );
  const [receiveDescription, setReceiveDescription] = useState("");
  const [invoice, setInvoice] = useState<string | null>(null);
  const [invoiceLabel, setInvoiceLabel] = useState<string>("");
  const [sparkAddress, setSparkAddress] = useState<string | null>(null);
  const [sparkAddressLoading, setSparkAddressLoading] = useState(false);
  const [sparkAddressError, setSparkAddressError] = useState<string | null>(
    null,
  );
  const sparkAddressAttemptedRef = useRef(false);
  const [sparkAddressCopied, setSparkAddressCopied] = useState(false);
  const [copied, setCopied] = useState(false);
  const [addressCopied, setAddressCopied] = useState(false);

  // Send state
  const [sendInput, setSendInput] = useState("");
  const [sendAmount, setSendAmount] = useState("");
  const [sendAsset, setSendAsset] = useState<SendAssetChoice>("btc");
  const [parsedSend, setParsedSend] = useState<ParsedSparkInputSummary | null>(
    null,
  );

  const hasUsdb = hasPositiveRawAmount(usdbBalanceRaw);
  const showUsdbRow = isSparkWallet && (stableBalanceActive || hasUsdb);

  const loadSparkAddress = useCallback(() => {
    setSparkAddressLoading(true);
    setSparkAddressError(null);
    getSparkReceiveAddress()
      .then((addr) => {
        setSparkAddress(addr);
      })
      .catch((err) => {
        console.warn("[FundsView] Failed to load Spark address:", err);
        setSparkAddressError("Spark address unavailable.");
      })
      .finally(() => setSparkAddressLoading(false));
  }, []);

  // Load Spark address once when switching to USDB receive tab (no retry loop on failure)
  useEffect(() => {
    if (
      subView === "receive" &&
      receiveAsset === "usdb" &&
      isSparkWallet &&
      !sparkAddress &&
      !sparkAddressAttemptedRef.current
    ) {
      sparkAddressAttemptedRef.current = true;
      loadSparkAddress();
    }
  }, [subView, receiveAsset, isSparkWallet, sparkAddress, loadSparkAddress]);

  // Parse pasted destination via Breez SDK so Spark invoices (spark1... with embedded amount/token)
  // are accurately distinguished from plain Spark addresses.
  const trimmedSend = sendInput.trim();
  useEffect(() => {
    if (!isSparkWallet || !trimmedSend || subView !== "send") {
      setParsedSend(null);
      return;
    }

    let canceled = false;
    const timer = setTimeout(() => {
      parseSparkPaymentInput(trimmedSend)
        .then((res) => {
          if (!canceled) {
            setParsedSend(res);
          }
        })
        .catch(() => {
          if (!canceled) {
            setParsedSend(null);
          }
        });
    }, 150);

    return () => {
      canceled = true;
      clearTimeout(timer);
    };
  }, [isSparkWallet, trimmedSend, subView]);

  // Detect destination type for Send form
  const isLightningAddress =
    parsedSend?.type === "lightningAddress" ||
    parsedSend?.type === "lnurlPay" ||
    (parsedSend === null &&
      trimmedSend.length > 0 &&
      !trimmedSend.toLowerCase().startsWith("lnbc") &&
      trimmedSend.includes("@"));
  const isSparkAddress =
    isSparkWallet &&
    trimmedSend.length > 0 &&
    parsedSend?.type === "sparkAddress";
  const isAmountlessSparkInvoice =
    isSparkWallet &&
    parsedSend?.type === "sparkInvoice" &&
    !parsedSend.hasEmbeddedAmount;
  const needsAmount =
    isLightningAddress || isSparkAddress || isAmountlessSparkInvoice;

  const handleCreateInvoice = async () => {
    const amount = parseInt(receiveAmount, 10);
    if (isNaN(amount) || amount <= 0) {
      setError("Please enter a valid amount");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const result = await createInvoice(
        amount,
        receiveDescription || undefined,
      );
      setInvoice(result.invoice);
      setInvoiceLabel(`${amount.toLocaleString()} sats`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to create invoice";
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateUsdbInvoice = async () => {
    const cleaned = receiveUsdbAmount.trim();
    let exactLabel: string;
    try {
      const units = parseTokenAmount(cleaned, USDB_DECIMALS);
      exactLabel = `$${formatTokenAmount(units, USDB_DECIMALS, 2)} USDB`;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Please enter a valid USDB amount",
      );
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const result = await createUsdbInvoice(
        cleaned,
        receiveDescription || undefined,
      );
      setInvoice(result.invoice);
      setInvoiceLabel(exactLabel);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to create USDB invoice";
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const handleCopyInvoice = async () => {
    if (!invoice) return;

    try {
      await navigator.clipboard.writeText(invoice);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Failed to copy to clipboard");
    }
  };

  const handleCopySparkAddress = async () => {
    if (!sparkAddress) return;
    try {
      await navigator.clipboard.writeText(sparkAddress);
      setSparkAddressCopied(true);
      setTimeout(() => setSparkAddressCopied(false), 2000);
    } catch {
      setError("Failed to copy to clipboard");
    }
  };

  const handleSendPayment = async () => {
    if (!trimmedSend) {
      setError("Please enter an invoice, Lightning address, or Spark address");
      return;
    }

    const effectiveSendUsdb =
      (isSparkAddress && sendAsset === "usdb") ||
      (isAmountlessSparkInvoice && Boolean(parsedSend?.isUsdb));

    if (isLightningAddress) {
      const amount = parseInt(sendAmount, 10);
      if (isNaN(amount) || amount <= 0) {
        setError("Please enter an amount to send");
        return;
      }
    } else if (isSparkAddress || isAmountlessSparkInvoice) {
      if (effectiveSendUsdb) {
        try {
          parseTokenAmount(sendAmount.trim(), USDB_DECIMALS);
        } catch (err) {
          setError(
            err instanceof Error
              ? err.message
              : "Please enter a valid USDB amount to send",
          );
          return;
        }
      } else {
        const amount = parseInt(sendAmount, 10);
        if (isNaN(amount) || amount <= 0) {
          setError("Please enter an amount in sats to send");
          return;
        }
      }
    }

    setLoading(true);
    setError(null);

    try {
      const metadata = isLightningAddress
        ? { amount: parseInt(sendAmount, 10) }
        : isSparkAddress || isAmountlessSparkInvoice
          ? effectiveSendUsdb
            ? { usdbAmount: sendAmount.trim() }
            : { amount: parseInt(sendAmount, 10) }
          : undefined;
      const result = await sendPayment(trimmedSend, metadata);
      if (result.success) {
        onToast?.("Payment sent!", "success");
        onBalanceChange?.();
        onBack();
      } else {
        setError(result.error || "Payment failed");
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Payment failed";
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const handleSubBack = () => {
    setSubView("main");
    setError(null);
    setInvoice(null);
    setInvoiceLabel("");
    setReceiveAmount("");
    setSelectedPreset(null);
    setReceiveUsdbAmount("");
    setSelectedUsdbPreset(null);
    setReceiveDescription("");
    setSendInput("");
    setSendAmount("");
    setSendAsset("btc");
    setParsedSend(null);
  };

  const handleCopyAddress = async () => {
    if (!lightningAddress) return;
    try {
      await navigator.clipboard.writeText(lightningAddress);
      setAddressCopied(true);
      setTimeout(() => setAddressCopied(false), 2000);
    } catch {
      setError("Failed to copy to clipboard");
    }
  };

  const handleSelectPreset = (amount: number) => {
    setSelectedPreset(amount);
    setReceiveAmount(String(amount));
  };

  const handleCustomAmount = () => {
    setSelectedPreset("custom");
    setReceiveAmount("");
  };

  const handleSelectUsdbPreset = (amount: string) => {
    setSelectedUsdbPreset(amount);
    setReceiveUsdbAmount(amount);
  };

  return (
    <>
      {subView === "main" && (
        <>
          <h2>{title}</h2>
          {error && <div className="wallet-error">{error}</div>}

          <div className="funds-balance-display">
            <span className="funds-balance-label">Balance</span>
            <span className="funds-balance-amount">
              <img
                src="/assets/bolt-yellow.svg"
                alt=""
                className="balance-bolt"
              />
              {balance !== undefined ? balance.toLocaleString() : "—"}
              <span className="funds-balance-unit">sats</span>
            </span>
            {showUsdbRow && (
              <div className="usdb-balance-pill">
                <span className="usdb-symbol">$</span>
                <span className="usdb-amount">
                  {usdbBalanceFormatted ?? "0.00"}
                </span>
                <span className="usdb-unit">USDB</span>
                {stableBalanceActive && (
                  <span className="usdb-auto-badge">Auto</span>
                )}
              </div>
            )}
          </div>

          <div className="funds-action-buttons">
            {!hideReceive && (
              <button
                className="funds-action-btn receive"
                onClick={() => setSubView("receive")}
              >
                <span className="funds-action-icon">↓</span>
                Receive
              </button>
            )}
            {!hideSend && (
              <button
                className="funds-action-btn send"
                onClick={() => setSubView("send")}
              >
                <span className="funds-action-icon">↑</span>
                Send
              </button>
            )}
          </div>
        </>
      )}

      {subView === "receive" && (
        <>
          <h2>{receiveAsset === "usdb" ? "Receive USDB" : "Receive Sats"}</h2>
          {error && <div className="wallet-error">{error}</div>}

          {!invoice && isSparkWallet && (
            <div className="asset-tab-row">
              <button
                type="button"
                className={`asset-tab-btn ${receiveAsset === "btc" ? "active" : ""}`}
                onClick={() => {
                  setReceiveAsset("btc");
                  setError(null);
                }}
              >
                Lightning (Sats)
              </button>
              <button
                type="button"
                className={`asset-tab-btn usdb ${receiveAsset === "usdb" ? "active" : ""}`}
                onClick={() => {
                  setReceiveAsset("usdb");
                  setError(null);
                }}
              >
                USDB (Spark)
              </button>
            </div>
          )}

          {!invoice ? (
            receiveAsset === "btc" ? (
              <>
                {stableBalanceActive && (
                  <p className="wallet-hint usdb-receive-note">
                    Stable Balance is ON — incoming sats automatically convert
                    to USDB.
                  </p>
                )}

                {/* Lightning Address section */}
                {lightningAddress && (
                  <div className="receive-section">
                    <div className="receive-section-header">
                      <span className="receive-section-title">
                        Lightning Address
                      </span>
                      <span className="receive-section-hint">
                        For any amount
                      </span>
                    </div>
                    <div className="receive-qr-container">
                      <QRCodeSVG
                        value={`lightning:${lightningAddress}`}
                        size={160}
                        level="M"
                        bgColor="#ffffff"
                        fgColor="#000000"
                        imageSettings={{
                          src: "/favicon.svg",
                          height: 32,
                          width: 32,
                          excavate: true,
                        }}
                      />
                    </div>
                    <div className="receive-address-display">
                      <code className="receive-address-text">
                        {lightningAddress}
                      </code>
                      <button
                        className="wallet-btn-small"
                        onClick={handleCopyAddress}
                      >
                        {addressCopied ? "Copied!" : "Copy"}
                      </button>
                    </div>
                  </div>
                )}

                {/* Invoice section */}
                <div className="receive-section">
                  <div className="receive-section-header">
                    <span className="receive-section-title">
                      {lightningAddress
                        ? "Or create invoice"
                        : "Create Invoice"}
                    </span>
                    <span className="receive-section-hint">
                      For specific amount
                    </span>
                  </div>

                  {/* Preset amounts */}
                  <div className="receive-presets">
                    {RECEIVE_PRESET_AMOUNTS.map((amount) => (
                      <button
                        key={amount}
                        className={`receive-preset-btn ${selectedPreset === amount ? "active" : ""}`}
                        onClick={() => handleSelectPreset(amount)}
                        disabled={loading}
                      >
                        {amount.toLocaleString()}
                      </button>
                    ))}
                    <button
                      className={`receive-preset-btn ${selectedPreset === "custom" ? "active" : ""}`}
                      onClick={handleCustomAmount}
                      disabled={loading}
                    >
                      Custom
                    </button>
                  </div>

                  {/* Custom amount input */}
                  {selectedPreset === "custom" && (
                    <div className="receive-custom-input">
                      <input
                        type="number"
                        className="wallet-input"
                        placeholder="Enter amount in sats"
                        value={receiveAmount}
                        onChange={(e) =>
                          setReceiveAmount(e.target.value.slice(0, 6))
                        }
                        disabled={loading}
                        min="1"
                        maxLength={6}
                        autoFocus
                      />
                    </div>
                  )}

                  <button
                    className="wallet-btn primary receive-create-btn"
                    onClick={handleCreateInvoice}
                    disabled={loading || !receiveAmount}
                  >
                    {loading ? "Creating..." : "Create Invoice"}
                  </button>
                </div>
              </>
            ) : (
              <>
                {/* Spark Address section (receives USDB & BTC directly) */}
                <div className="receive-section">
                  <div className="receive-section-header">
                    <span className="receive-section-title">Spark Address</span>
                    <span className="receive-section-hint">
                      USDB or BTC · 0 fee
                    </span>
                  </div>
                  {sparkAddressLoading ? (
                    <p className="wallet-hint">
                      <Shimmer text="Loading Spark address..." />
                    </p>
                  ) : sparkAddress ? (
                    <>
                      <div className="receive-qr-container">
                        <QRCodeSVG
                          value={sparkAddress}
                          size={160}
                          level="M"
                          bgColor="#ffffff"
                          fgColor="#000000"
                          imageSettings={{
                            src: "/favicon.svg",
                            height: 32,
                            width: 32,
                            excavate: true,
                          }}
                        />
                      </div>
                      <div className="receive-address-display">
                        <code className="receive-address-text">
                          {sparkAddress.length > 22
                            ? `${sparkAddress.slice(0, 12)}…${sparkAddress.slice(-8)}`
                            : sparkAddress}
                        </code>
                        <button
                          className="wallet-btn-small"
                          onClick={handleCopySparkAddress}
                        >
                          {sparkAddressCopied ? "Copied!" : "Copy"}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="receive-address-display">
                      <span className="wallet-hint">
                        {sparkAddressError || "Spark address unavailable."}
                      </span>
                      <button
                        type="button"
                        className="wallet-btn-small"
                        onClick={loadSparkAddress}
                      >
                        Retry
                      </button>
                    </div>
                  )}
                </div>

                {/* USDB Spark Invoice section */}
                <div className="receive-section">
                  <div className="receive-section-header">
                    <span className="receive-section-title">
                      Create USDB Invoice
                    </span>
                    <span className="receive-section-hint">
                      For specific USD amount
                    </span>
                  </div>

                  <div className="receive-presets">
                    {RECEIVE_USDB_PRESETS.map((amount) => (
                      <button
                        key={amount}
                        className={`receive-preset-btn ${selectedUsdbPreset === amount ? "active" : ""}`}
                        onClick={() => handleSelectUsdbPreset(amount)}
                        disabled={loading}
                      >
                        ${amount}
                      </button>
                    ))}
                    <button
                      className={`receive-preset-btn ${selectedUsdbPreset === "custom" ? "active" : ""}`}
                      onClick={() => {
                        setSelectedUsdbPreset("custom");
                        setReceiveUsdbAmount("");
                      }}
                      disabled={loading}
                    >
                      Custom
                    </button>
                  </div>

                  {selectedUsdbPreset === "custom" && (
                    <div className="receive-custom-input">
                      <input
                        type="number"
                        step="0.01"
                        className="wallet-input"
                        placeholder="Enter amount in USDB (e.g. 2.50)"
                        value={receiveUsdbAmount}
                        onChange={(e) =>
                          setReceiveUsdbAmount(e.target.value.slice(0, 12))
                        }
                        disabled={loading}
                        min="0.01"
                        autoFocus
                      />
                    </div>
                  )}

                  <button
                    className="wallet-btn primary receive-create-btn"
                    onClick={handleCreateUsdbInvoice}
                    disabled={loading || !receiveUsdbAmount}
                  >
                    {loading ? "Creating..." : "Create USDB Invoice"}
                  </button>
                </div>
              </>
            )
          ) : (
            <>
              <div className="receive-qr-container">
                <QRCodeSVG
                  value={invoice}
                  size={180}
                  level="M"
                  bgColor="#ffffff"
                  fgColor="#000000"
                  imageSettings={{
                    src: "/favicon.svg",
                    height: 36,
                    width: 36,
                    excavate: true,
                  }}
                />
              </div>

              <div className="receive-invoice-container">
                <div className="receive-invoice-row">
                  <code className="receive-invoice-text">
                    {invoice.substring(0, 12)}…
                    {invoice.substring(invoice.length - 8)}
                  </code>
                  <button
                    className="wallet-btn-small"
                    onClick={handleCopyInvoice}
                  >
                    {copied ? "Copied!" : "Copy"}
                  </button>
                </div>

                <p className="receive-invoice-hint">
                  Scan QR code or copy invoice to receive {invoiceLabel}
                </p>
              </div>
            </>
          )}
        </>
      )}

      {subView === "send" && (
        <>
          <h2>Send Funds</h2>
          {error && <div className="wallet-error">{error}</div>}

          <div className="wallet-section">
            <label className="wallet-input-label">
              {isSparkWallet
                ? "Invoice, Lightning Address, or Spark Address"
                : "Invoice or Lightning Address"}
            </label>
            <textarea
              className="wallet-input"
              placeholder={
                isSparkWallet
                  ? "lnbc..., user@wallet.com, or spark1..."
                  : "lnbc... or user@wallet.com"
              }
              value={sendInput}
              onChange={(e) => setSendInput(e.target.value)}
              disabled={loading}
              rows={3}
            />
            {!needsAmount && !parsedSend?.formattedAmount && (
              <p className="wallet-hint wallet-input-hint">
                {isSparkWallet
                  ? "Paste a Lightning invoice (lnbc...), Lightning address, or Spark address/invoice (BTC or USDB)."
                  : "Paste a Lightning invoice (lnbc...) or enter a Lightning address (user@domain.com)"}
              </p>
            )}
            {parsedSend?.formattedAmount && (
              <p className="wallet-hint" style={{ marginTop: "6px" }}>
                Detected{" "}
                {parsedSend.type === "sparkInvoice"
                  ? parsedSend.isUsdb
                    ? "USDB Spark invoice"
                    : "Spark invoice"
                  : "Lightning invoice"}
                : <strong>{parsedSend.formattedAmount}</strong>
              </p>
            )}
          </div>

          {isSparkAddress && (
            <div className="asset-tab-row" style={{ marginBottom: "14px" }}>
              <button
                type="button"
                className={`asset-tab-btn ${sendAsset === "btc" ? "active" : ""}`}
                onClick={() => {
                  setSendAsset("btc");
                  setSendAmount("");
                }}
              >
                Send Sats
              </button>
              <button
                type="button"
                className={`asset-tab-btn usdb ${sendAsset === "usdb" ? "active" : ""}`}
                onClick={() => {
                  setSendAsset("usdb");
                  setSendAmount("");
                }}
              >
                Send USDB
              </button>
            </div>
          )}

          {/* Show amount input for lightning addresses or Spark addresses */}
          {needsAmount && (
            <div className="wallet-section">
              <label className="wallet-input-label">
                {isSparkAddress && sendAsset === "usdb"
                  ? "Amount (USDB)"
                  : "Amount (sats)"}
              </label>
              <input
                type="number"
                step={isSparkAddress && sendAsset === "usdb" ? "0.01" : "1"}
                className="wallet-input"
                placeholder={
                  isSparkAddress && sendAsset === "usdb"
                    ? "Enter amount in USDB (e.g. 5.00)"
                    : "Enter amount in sats"
                }
                value={sendAmount}
                onChange={(e) => setSendAmount(e.target.value.slice(0, 12))}
                disabled={loading}
                min={isSparkAddress && sendAsset === "usdb" ? "0.01" : "1"}
              />
            </div>
          )}

          <div className="wallet-actions">
            <button
              className="wallet-btn secondary"
              onClick={handleSubBack}
              disabled={loading}
            >
              Back
            </button>
            <button
              className="wallet-btn primary"
              onClick={handleSendPayment}
              disabled={
                loading ||
                !trimmedSend ||
                (needsAmount ? !sendAmount.trim() : false)
              }
            >
              {loading ? "Sending..." : "Send Payment"}
            </button>
          </div>
        </>
      )}
    </>
  );
}

export function WalletSettings({ onClose, onToast }: WalletSettingsProps) {
  useBodyScrollLock(true);
  const {
    wallets,
    activeWallet,
    createSparkWallet,
    importSparkWallet,
    reconnectSparkWallet,
    hasSparkWallet,
    setStableBalance,
    connectNwcWallet,
    reconnectNwcWallet,
    hasNwcWallet,
    nwcCapabilities,
    nwcLightningAddress,
    bitcoinConnectConnected,
    bitcoinConnectCapabilities,
    bitcoinConnectLightningAddress,
    connectBitcoinConnect,
    disconnectBitcoinConnect,
    disconnect,
    refreshBalance,
    state,
  } = useWallet();

  const [view, setView] = useState<ViewState>("main");
  const [sparkMnemonic, setSparkMnemonic] = useState("");
  const [nwcUriInput, setNwcUriInput] = useState("");
  const [backupConfirmed, setBackupConfirmed] = useState(() => {
    const currentUser = getCurrentUser();
    if (!currentUser?.pubkey) return false;
    return localStorage.getItem(`wwz_backup_confirmed_${currentUser.pubkey}`) === "true";
  });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [togglingStableBalance, setTogglingStableBalance] = useState(false);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [checkingBackup, setCheckingBackup] = useState(false);
  const [sparkBackupsChecked, setSparkBackupsChecked] = useState(false);
  const [sparkBackups, setSparkBackups] = useState<SparkBackupEntry[]>([]);
  const [checkingNwcBackups, setCheckingNwcBackups] = useState(false);
  const [nwcBackups, setNwcBackups] = useState<NwcBackupItem[]>([]);
  const [ownNwcBackupStatus, setOwnNwcBackupStatus] = useState<{
    checked: boolean;
    exists: boolean;
    createdAt?: number;
  }>({ checked: false, exists: false });

  const handleToggleStableBalance = async () => {
    const nextEnabled = !state.stableBalanceActive;
    try {
      setTogglingStableBalance(true);
      setError(null);
      const isActive = await setStableBalance(nextEnabled);
      onToast?.(
        isActive
          ? "USDB Stable Balance enabled"
          : "USDB Stable Balance disabled (converting to sats)",
        "success",
      );
    } catch (e) {
      const message =
        e instanceof Error ? e.message : "Failed to update Stable Balance";
      setError(message);
      onToast?.(message, "error");
    } finally {
      setTogglingStableBalance(false);
    }
  };

  // Transaction history state
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loadingTransactions, setLoadingTransactions] = useState(false);
  const [hasMoreTransactions, setHasMoreTransactions] = useState(false);
  const [expandedTxId, setExpandedTxId] = useState<string | null>(null);
  const [zapProfiles, setZapProfiles] = useState<
    Map<string, { name?: string; picture?: string }>
  >(new Map());
  // People you have played, for the "From an opponent" zap label.
  const opponents = useMemo(
    () => opponentsOf(getCurrentUser()?.pubkey),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions],
  );
  const TRANSACTIONS_PER_PAGE = 30;

  // Wallet removal confirmation state
  const [walletToRemove, setWalletToRemove] = useState<{
    id: string;
    name: string;
    kind: WalletKind;
  } | null>(null);
  const [clearFromBrowser, setClearFromBrowser] = useState(true);

  // Backup deletion confirmation state
  const [backupToDelete, setBackupToDelete] = useState<"spark" | "nwc" | null>(
    null,
  );

  // View credentials state
  const [showMnemonic, setShowMnemonic] = useState(false);
  const [viewMnemonic, setViewMnemonic] = useState<string | null>(null);
  const [showNwcUri, setShowNwcUri] = useState(false);
  const [viewNwcUri, setViewNwcUri] = useState<string | null>(null);
  const [nwcUriCopied, setNwcUriCopied] = useState(false);
  // Lightning address state
  const [sparkLnAddress, setSparkLnAddress] = useState<string | null>(
    getSparkLightningAddress,
  );
  const [sparkLnAddressLoading, setSparkLnAddressLoading] = useState(false);
  const [profileLnAddress, setProfileLnAddress] = useState<string | null>(null);
  const [newUsername, setNewUsername] = useState("");
  const [usernameAvailable, setUsernameAvailable] = useState<boolean | null>(
    null,
  );
  const [checkingUsername, setCheckingUsername] = useState(false);
  const [lnAddressToDelete, setLnAddressToDelete] = useState(false);
  const balanceKnown = state.balance !== undefined && state.balance !== null;

  // Load transactions when entering transactions view
  const loadTransactions = useCallback(
    async (reset = false) => {
      if (loadingTransactions) return;
      setLoadingTransactions(true);
      try {
        const offset = reset ? 0 : transactions.length;
        const result = await getTransactionHistory({
          limit: TRANSACTIONS_PER_PAGE,
          offset,
        });
        if (reset) {
          setTransactions(result.transactions);
        } else {
          setTransactions((prev) => [...prev, ...result.transactions]);
        }
        setHasMoreTransactions(result.hasMore);
      } catch (e) {
        console.error("Failed to load transactions:", e);
      } finally {
        setLoadingTransactions(false);
      }
    },
    [loadingTransactions, transactions.length],
  );

  useEffect(() => {
    if (view === "transactions") {
      loadTransactions(true);
    }
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch profiles for zap transactions
  useEffect(() => {
    const pubkeys = new Set<string>();
    for (const tx of transactions) {
      if (tx.zapPubkey && !zapProfiles.has(tx.zapPubkey)) {
        pubkeys.add(tx.zapPubkey);
      }
    }
    if (pubkeys.size === 0) return;

    let canceled = false;
    for (const pubkey of pubkeys) {
      fetchProfile(pubkey)
        .then((profile) => {
          if (canceled) return;
          setZapProfiles((prev) => {
            const next = new Map(prev);
            next.set(pubkey, {
              name: profile?.displayName || profile?.name || undefined,
              picture: profile?.picture || undefined,
            });
            return next;
          });
        })
        .catch(() => {
          // Ignore — we'll just show the fallback arrow icon
        });
    }
    return () => {
      canceled = true;
    };
  }, [transactions]); // eslint-disable-line react-hooks/exhaustive-deps

  // Check for Nostr backups when entering spark-options view
  const scanSparkBackups = useCallback(() => {
    const currentUser = getCurrentUser();
    setSparkBackupsChecked(false);
    if (!currentUser?.pubkey) {
      setSparkBackups([]);
      setCheckingBackup(false);
      return;
    }
    setCheckingBackup(true);
    setSparkBackups([]);
    listSparkBackups(currentUser.pubkey)
      .then((backups) => setSparkBackups(backups))
      .catch(() => setSparkBackups([]))
      .finally(() => {
        setCheckingBackup(false);
        setSparkBackupsChecked(true);
      });
  }, []);

  useEffect(() => {
    if (view === "spark-options") scanSparkBackups();
  }, [view, scanSparkBackups]);

  const scanNwcBackups = useCallback(async () => {
    const currentUser = getCurrentUser();
    if (!currentUser?.pubkey) {
      setNwcBackups([]);
      setCheckingNwcBackups(false);
      return;
    }
    setCheckingNwcBackups(true);
    setNwcBackups([]);
    try {
      const backups = await listNwcBackups(currentUser.pubkey);
      setNwcBackups(backups);
    } catch {
      setNwcBackups([]);
    } finally {
      setCheckingNwcBackups(false);
    }
  }, []);

  // Check for compatible NWC backups (Words With Zaps, Sidecar, zap.cooking, Amethyst, Wisp)
  useEffect(() => {
    if (view === "nwc-options") {
      void scanNwcBackups();
    }
  }, [view, scanNwcBackups]);

  // Check Words With Zaps' own NWC backup status when entering Manage Backups
  useEffect(() => {
    if (
      view === "backup" &&
      (hasNwcWallet || activeWallet?.kind === WalletKind.NWC)
    ) {
      const currentUser = getCurrentUser();
      if (currentUser?.pubkey) {
        checkOwnNwcBackupStatus(currentUser.pubkey)
          .then((res) =>
            setOwnNwcBackupStatus({
              checked: true,
              exists: res.exists,
              createdAt: res.createdAt,
            }),
          )
          .catch(() => setOwnNwcBackupStatus({ checked: true, exists: false }));
      }
    }
  }, [view, hasNwcWallet, activeWallet?.kind]);

  // Load lightning addresses when entering lightning-address or funds view
  useEffect(() => {
    if (view === "lightning-address" || view === "funds") {
      // Get Spark lightning address - first check cached, then refresh from SDK
      const cachedSparkAddr = getSparkLightningAddress();
      setSparkLnAddress(cachedSparkAddr);

      if (hasSparkWallet) {
        // If no cached address, show loading while we fetch from SDK
        if (!cachedSparkAddr && view === "lightning-address") {
          setSparkLnAddressLoading(true);
        }
        refreshSparkLightningAddress()
          .then((addr) => {
            setSparkLnAddress(addr);
          })
          .catch(() => {
            // Keep cached value if refresh fails
          })
          .finally(() => {
            setSparkLnAddressLoading(false);
          });
      }

      // Only load profile and reset form for lightning-address view
      if (view === "lightning-address") {
        // Get profile lightning address
        const currentUser = getCurrentUser();
        if (currentUser?.pubkey) {
          fetchProfile(currentUser.pubkey)
            .then((profile) => {
              setProfileLnAddress(profile?.lud16 || null);
            })
            .catch(() => setProfileLnAddress(null));
        }

        // Reset form state
        setNewUsername("");
        setUsernameAvailable(null);
        setLnAddressToDelete(false);
      }
    }
  }, [view, hasSparkWallet]);

  // Debounced username availability check
  useEffect(() => {
    if (!newUsername.trim() || view !== "lightning-address") {
      setUsernameAvailable(null);
      return;
    }

    const timer = setTimeout(async () => {
      setCheckingUsername(true);
      try {
        const available = await checkLightningAddressAvailable(
          newUsername.trim(),
        );
        setUsernameAvailable(available);
      } catch {
        setUsernameAvailable(null);
      } finally {
        setCheckingUsername(false);
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [newUsername, view]);

  const handleCreateSpark = async () => {
    try {
      setLoading(true);
      setLoadingAction("creating");
      setError(null);
      await createSparkWallet();
      // Skip mnemonic screen — glow on "Manage Backups" nudges backup
      setView("main");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create wallet");
    } finally {
      setLoading(false);
      setLoadingAction(null);
    }
  };

  const handleImportSpark = async () => {
    try {
      setLoading(true);
      setError(null);
      await importSparkWallet(sparkMnemonic.trim());
      setSparkMnemonic("");
      setView("main");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to import wallet");
    } finally {
      setLoading(false);
    }
  };

  const handleBackupSpark = async () => {
    const currentUser = getCurrentUser();
    if (!currentUser?.pubkey) {
      setError("Must be logged in to backup");
      return;
    }

    try {
      setLoading(true);
      setError(null);
      await backupSparkToNostr(currentUser.pubkey);
      setBackupStatus("Spark backup saved to Nostr");
      markBackupConfirmed();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Backup failed");
    } finally {
      setLoading(false);
    }
  };

  const handleBackupNwc = async () => {
    const currentUser = getCurrentUser();
    if (!currentUser?.pubkey) {
      setError("Must be logged in to backup");
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const evt = await backupNwcToNostr(currentUser.pubkey);
      setOwnNwcBackupStatus({
        checked: true,
        exists: true,
        createdAt: evt.created_at || Math.floor(Date.now() / 1000),
      });
      setBackupStatus(
        "NWC backup saved to Nostr (encrypted with NIP-44)",
      );
      onToast?.("NWC backup saved to Nostr", "success");
    } catch (e) {
      setError(e instanceof Error ? e.message : "NWC backup failed");
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmDeleteBackup = async () => {
    if (!backupToDelete) return;

    const currentUser = getCurrentUser();
    if (!currentUser?.pubkey) {
      setError("Must be logged in to delete backup");
      setBackupToDelete(null);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      if (backupToDelete === "spark") {
        await deleteSparkBackupFromNostr(currentUser.pubkey);
        setBackupStatus("Spark backup deleted from Nostr");
      } else if (backupToDelete === "nwc") {
        await deleteNwcBackupFromNostr(currentUser.pubkey);
        setOwnNwcBackupStatus({ checked: true, exists: false });
        setBackupStatus("Words With Zaps NWC backup deleted from Nostr");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setLoading(false);
      setBackupToDelete(null);
    }
  };

  const handleRestoreSparkBackup = async (backup: SparkBackupEntry) => {
    const currentUser = getCurrentUser();
    if (!currentUser?.pubkey) {
      setError("Must be logged in to restore");
      return;
    }

    try {
      setLoading(true);
      setLoadingAction(`restoring:${backup.id}`);
      const mnemonic = await restoreSparkBackup(currentUser.pubkey, backup);
      await importSparkWallet(mnemonic);
      // Force sync and refresh balance after restore
      await refreshBalance(true);
      setBackupStatus("Spark wallet restored from Nostr");
      setView("main");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Restore failed");
    } finally {
      setLoading(false);
      setLoadingAction(null);
    }
  };

  const handleReconnectSpark = async () => {
    try {
      setLoading(true);
      setError(null);
      await reconnectSparkWallet();
      setView("main");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to reconnect Spark wallet",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleConnectNwcUri = async () => {
    const trimmed = nwcUriInput.trim();
    if (!trimmed) return;

    try {
      setLoading(true);
      setLoadingAction("connecting-nwc");
      setError(null);
      await connectNwcWallet(trimmed);
      setNwcUriInput("");
      setBackupStatus("NWC wallet connected");
      onToast?.("NWC wallet connected", "success");
      setView("main");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to connect NWC wallet",
      );
    } finally {
      setLoading(false);
      setLoadingAction(null);
    }
  };

  const handleRestoreNwcBackup = async (backup: NwcBackupItem) => {
    try {
      setLoading(true);
      setLoadingAction(`restoring-nwc:${backup.id}`);
      setError(null);
      await connectNwcWallet(backup.uri, { name: backup.walletName });
      setBackupStatus(`NWC wallet restored from ${backup.sourceApp}`);
      onToast?.(`Restored NWC wallet from ${backup.sourceApp}`, "success");
      setView("main");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to restore NWC wallet",
      );
    } finally {
      setLoading(false);
      setLoadingAction(null);
    }
  };

  const handleReconnectNwc = async () => {
    try {
      setLoading(true);
      setLoadingAction("reconnecting-nwc");
      setError(null);
      await reconnectNwcWallet();
      onToast?.("NWC wallet reconnected", "success");
      setView("main");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to reconnect NWC wallet",
      );
    } finally {
      setLoading(false);
      setLoadingAction(null);
    }
  };

  const handleConfirmRemoveWallet = async () => {
    if (!walletToRemove) return;

    try {
      setLoading(true);

      // Handle external wallets
      if (walletToRemove.id === "bitcoin-connect") {
        await disconnectBitcoinConnect();
      } else {
        await disconnect(walletToRemove.id, { clearFromBrowser });
      }

      setWalletToRemove(null);
      setClearFromBrowser(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to remove wallet");
    } finally {
      setLoading(false);
    }
  };

  const markBackupConfirmed = () => {
    const currentUser = getCurrentUser();
    if (currentUser?.pubkey) {
      localStorage.setItem(`wwz_backup_confirmed_${currentUser.pubkey}`, "true");
    }
    setBackupConfirmed(true);
  };


  // View credentials handlers
  const handleViewMnemonic = async () => {
    const currentUser = getCurrentUser();
    if (!currentUser?.pubkey) return;

    try {
      const mnemonic = await loadMnemonic(currentUser.pubkey);
      if (mnemonic) {
        setViewMnemonic(mnemonic);
        setShowMnemonic(true);
      } else {
        setError("Could not load recovery phrase");
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to load recovery phrase",
      );
    }
  };

  const handleViewNwcUri = async () => {
    const currentUser = getCurrentUser();
    try {
      const uri =
        getActiveNwcUri() ||
        (currentUser?.pubkey ? await loadNwcUri(currentUser.pubkey) : null);
      if (uri) {
        setViewNwcUri(uri);
        setNwcUriCopied(false);
        setShowNwcUri(true);
      } else {
        setError("Could not load NWC connection string");
      }
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Failed to load NWC connection string",
      );
    }
  };

  const handleCopyNwcUri = async () => {
    if (!viewNwcUri) return;
    try {
      await navigator.clipboard.writeText(viewNwcUri);
      setNwcUriCopied(true);
      setTimeout(() => setNwcUriCopied(false), 2000);
    } catch {
      setError("Failed to copy to clipboard");
    }
  };

  // Lightning address handlers
  const handleRegisterLightningAddress = async () => {
    if (!newUsername.trim() || !usernameAvailable) return;

    try {
      setLoading(true);
      setError(null);
      const address = await registerLightningAddress(newUsername.trim());
      setSparkLnAddress(address);
      setNewUsername("");
      setUsernameAvailable(null);
      setBackupStatus(`Lightning address ${address} registered!`);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to register lightning address",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteLightningAddress = async () => {
    try {
      setLoading(true);
      setError(null);
      await deleteLightningAddress();
      setSparkLnAddress(null);
      setLnAddressToDelete(false);
      setBackupStatus("Lightning address deleted");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to delete lightning address",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateProfileLightningAddress = async (newAddress: string) => {
    try {
      setLoading(true);
      setError(null);
      await updateProfileLightningAddress(newAddress);
      setProfileLnAddress(newAddress);
      setBackupStatus("Profile lightning address updated!");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update profile");
    } finally {
      setLoading(false);
    }
  };

  // Get the active wallet's lightning address
  const getActiveWalletLightningAddress = (): string | null => {
    if (!activeWallet) return null;
    if (activeWallet.kind === WalletKind.SPARK) return sparkLnAddress;
    if (activeWallet.kind === WalletKind.NWC) return nwcLightningAddress;
    return null;
  };


  // Wallet removal confirmation modal
  if (walletToRemove) {
    const isExternalWallet = walletToRemove.id === "bitcoin-connect";

    return (
      <div className="wallet-settings-overlay t-overlay-in">
        <div className="wallet-settings-modal t-overlay-panel-in">
          <h2>Disconnect Wallet</h2>
          <p className="wallet-hint" style={{ marginBottom: "16px" }}>
            Are you sure you want to disconnect{" "}
            <strong>{walletToRemove.name}</strong>?
          </p>

          {!isExternalWallet &&
            (walletToRemove.kind === WalletKind.SPARK ||
              walletToRemove.kind === WalletKind.NWC) && (
            <label className="wallet-checkbox-label">
              <input
                type="checkbox"
                checked={clearFromBrowser}
                onChange={(e) => setClearFromBrowser(e.target.checked)}
              />
              <span>Also clear wallet from this browser</span>
            </label>
          )}

          <p
            className="wallet-hint"
            style={{ marginTop: "12px", fontSize: "11px" }}
          >
            {isExternalWallet
              ? "You can reconnect anytime."
              : clearFromBrowser
                ? "Your wallet backup on Nostr relays will remain. You can restore it later."
                : "Wallet will stay in browser storage for quick reconnection."}
          </p>

          <div className="wallet-actions" style={{ marginTop: "20px" }}>
            <button
              className="wallet-btn secondary"
              onClick={() => {
                setWalletToRemove(null);
                setClearFromBrowser(true);
              }}
            >
              Cancel
            </button>
            <button
              className="wallet-btn danger"
              onClick={handleConfirmRemoveWallet}
              disabled={loading}
            >
              {loading ? "Disconnecting..." : "Disconnect"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="wallet-settings-overlay t-overlay-in">
      <div className="wallet-settings-modal t-overlay-panel-in">
        <button
          className="wallet-settings-close"
          onClick={() => {
            if (view === "main") {
              onClose();
            } else {
              setView("main");
              setError(null);
              setBackupStatus(null);
              setTransactions([]);
            }
          }}
        >
          &times;
        </button>

        {view === "main" && (
          <>
            <h2>Wallet Settings</h2>

            {error && <div className="wallet-error">{error}</div>}
            {backupStatus && (
              <div className="wallet-success">{backupStatus}</div>
            )}

            {/* Balance */}
            {(activeWallet || bitcoinConnectConnected) && (
              <>
                <div className="wallet-balance">
                  <span className="balance-label">Balance</span>
                  <span className="balance-amount">
                    <img
                      src="/assets/bolt-yellow.svg"
                      alt=""
                      className="balance-bolt"
                    />
                    {balanceKnown
                      ? (state.balance ?? 0).toLocaleString()
                      : "..."}
                  </span>
                  {activeWallet?.kind === WalletKind.SPARK &&
                    (state.stableBalanceActive ||
                      hasPositiveRawAmount(state.usdbBalanceRaw)) && (
                      <div className="usdb-balance-pill">
                        <span className="usdb-symbol">$</span>
                        <span className="usdb-amount">
                          {state.usdbBalanceFormatted ?? "0.00"}
                        </span>
                        <span className="usdb-unit">USDB</span>
                        {state.stableBalanceActive && (
                          <span className="usdb-auto-badge">Auto</span>
                        )}
                      </div>
                    )}
                </div>
                {/* Action buttons row.
                    Spark: full Manage Funds + History + Refresh.
                    NWC / Bitcoin Connect: only show buttons the connected
                    wallet supports (capabilities feature-detected via
                    NIP-47 get_info / kind 13194). */}
                {(() => {
                  const isBC = !activeWallet && bitcoinConnectConnected;
                  const isNwc = activeWallet?.kind === WalletKind.NWC;
                  const isSpark = activeWallet?.kind === WalletKind.SPARK;
                  const showFunds =
                    isSpark ||
                    (isNwc && (nwcCapabilities.receive || nwcCapabilities.pay)) ||
                    (isBC && bitcoinConnectCapabilities.receive);
                  const showHistory =
                    isSpark ||
                    (isNwc && nwcCapabilities.history) ||
                    (isBC && bitcoinConnectCapabilities.history);
                  const showRefresh = isSpark || isNwc || isBC;
                  if (!showFunds && !showHistory && !showRefresh) return null;
                  const fundsLabel = isBC
                    ? "Top Up"
                    : isNwc
                      ? nwcCapabilities.pay && nwcCapabilities.receive
                        ? "Manage Funds"
                        : nwcCapabilities.receive
                          ? "Top Up"
                          : "Send"
                      : "Manage Funds";
                  return (
                    <div className="balance-actions-row">
                      {showFunds && (
                        <button
                          className="balance-action-btn"
                          onClick={() => setView("funds")}
                        >
                          {fundsLabel}
                        </button>
                      )}
                      {showHistory && (
                        <button
                          className="balance-action-btn"
                          onClick={() => setView("transactions")}
                        >
                          History
                        </button>
                      )}
                      {showRefresh && (
                        <button
                          className={`balance-action-btn icon ${loading ? "is-loading" : ""}`}
                          onClick={async () => {
                            const balance = await refreshBalance(true);
                            if (balance !== null) {
                              onToast?.("Balance synced", "success");
                            } else {
                              onToast?.("Balance sync failed", "error");
                            }
                          }}
                          disabled={loading}
                          aria-label="Sync balance"
                          title="Sync balance"
                        >
                          <TbRefresh />
                        </button>
                      )}
                    </div>
                  );
                })()}
              </>
            )}

            {/* Connected Wallet */}
            {(wallets.length > 0 || bitcoinConnectConnected) && (
              <div className="wallet-section">
                <h3>Connected Wallet</h3>
                <div className="wallet-list">
                  {/* Embedded / managed wallets (Spark & NWC) */}
                  {wallets.map((wallet) => {
                    const isNwc = wallet.kind === WalletKind.NWC;
                    return (
                      <div
                        key={wallet.id}
                        className={`wallet-item ${wallet.active ? "active" : ""}`}
                      >
                        <div
                          className={`wallet-item-icon ${isNwc ? "nwc" : "spark"}`}
                        >
                          {isNwc ? <NwcLogo /> : <SparkLogo />}
                        </div>
                        <div className="wallet-item-info">
                          <span className="wallet-item-name">
                            {wallet.name}
                          </span>
                          <span className="wallet-item-type">
                            {isNwc
                              ? wallet.data?.lud16 || "NWC"
                              : "Non-custodial"}
                          </span>
                        </div>
                        <div className="wallet-item-actions">
                          <button
                            className="wallet-btn-small danger"
                            onClick={() =>
                              setWalletToRemove({
                                id: wallet.id,
                                name: wallet.name,
                                kind: wallet.kind,
                              })
                            }
                            title="Remove wallet"
                          >
                            <span className="btn-label">Remove</span>
                            <span className="btn-icon">&times;</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {/* Bitcoin Connect external wallet */}
                  {bitcoinConnectConnected && (
                    <div className="wallet-item active">
                      <div className="wallet-item-icon bitcoin-connect">
                        <BitcoinConnectLogo />
                      </div>
                      <div className="wallet-item-info">
                        <span className="wallet-item-name">
                          Bitcoin Connect
                        </span>
                        <span className="wallet-item-type">External</span>
                      </div>
                      <div className="wallet-item-actions">
                        <button
                          className="wallet-btn-small danger"
                          onClick={() =>
                            setWalletToRemove({
                              id: "bitcoin-connect",
                              name: "Bitcoin Connect",
                              kind: WalletKind.SPARK, // placeholder kind for external wallet
                            })
                          }
                          title="Remove wallet"
                        >
                          <span className="btn-label">Remove</span>
                          <span className="btn-icon">&times;</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Stable Balance (USDB) - show when Spark wallet connected */}
            {activeWallet?.kind === WalletKind.SPARK &&
              !bitcoinConnectConnected && (
                <div className="wallet-section">
                  <h3>Stable Balance (USDB)</h3>
                  <div className="stable-balance-card">
                    <div className="stable-balance-info">
                      <span className="stable-balance-title">
                        Auto-convert to USDB
                      </span>
                      <span className="stable-balance-desc">
                        Hold incoming payments as USD-pegged USDB on Spark.
                        Zaps convert back to sats automatically.
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(state.stableBalanceActive)}
                      className={`stable-toggle-switch ${state.stableBalanceActive ? "active" : ""}`}
                      onClick={handleToggleStableBalance}
                      disabled={togglingStableBalance || loading}
                      title={
                        state.stableBalanceActive
                          ? "Disable USDB Stable Balance"
                          : "Enable USDB Stable Balance"
                      }
                    >
                      <span className="stable-toggle-knob" />
                    </button>
                  </div>
                </div>
              )}

            {/* Lightning Address - show when Spark wallet connected */}
            {activeWallet?.kind === WalletKind.SPARK &&
              !bitcoinConnectConnected && (
                <div className="wallet-section">
                  <h3>Lightning Address</h3>
                  <button
                    className={`wallet-btn secondary${!sparkLnAddress ? " glow-pulse" : ""}`}
                    onClick={() => setView("lightning-address")}
                    style={{ width: "100%" }}
                  >
                    Manage Lightning Address
                  </button>
                </div>
              )}

            {/* Add Wallet */}
            {!bitcoinConnectConnected && wallets.length === 0 && (
              <div className="wallet-section">
                <h3>Add Wallet</h3>
                <div className="wallet-options">
                  <WalletOptionCard
                    icon={<SparkLogo />}
                    iconClass="spark"
                    title={
                      hasSparkWallet
                        ? "Reconnect Non-Custodial Wallet"
                        : "Non-Custodial Wallet"
                    }
                    subtitle={
                      hasSparkWallet
                        ? "Saved in browser (Spark)"
                        : "Breez SDK + Spark"
                    }
                    badge={hasSparkWallet ? undefined : "Best for new users"}
                    onClick={
                      hasSparkWallet
                        ? handleReconnectSpark
                        : () => setView("spark-options")
                    }
                  />
                  <WalletOptionCard
                    icon={<NwcLogo />}
                    iconClass="nwc"
                    title="Nostr Wallet Connect"
                    subtitle="Paste or restore a saved wallet string"
                    onClick={() => {
                      setError(null);
                      setBackupStatus(null);
                      setView("nwc-options");
                    }}
                  />
                  {/* External wallet option - only show if no embedded wallet */}
                  <WalletOptionCard
                    icon={<BitcoinConnectLogo />}
                    iconClass="bitcoin-connect"
                    title="Bitcoin Connect"
                    subtitle="Link an external wallet"
                    onClick={connectBitcoinConnect}
                  />
                </div>
              </div>
            )}

            {/* Backup - hide when external Bitcoin Connect wallet is connected */}
            {!bitcoinConnectConnected && (
              <div className="wallet-section">
                <h3>Backup & Restore</h3>
                <div className="wallet-add-options">
                  <button
                    className={`wallet-btn secondary${hasSparkWallet && !backupConfirmed ? " glow-pulse" : ""}`}
                    onClick={() => setView("backup")}
                  >
                    Manage Backups
                  </button>
                </div>
              </div>
            )}

            {/* Disclaimer */}
            <p className="wallet-disclaimer">
              <strong>IMPORTANT:</strong> Words With Zaps never holds user
              funds. You manage your own wallet and are responsible for securing
              it properly.
            </p>
          </>
        )}

        {view === "spark-options" && (
          <>
            <h2>Non-Custodial Wallet</h2>
            {error && <div className="wallet-error">{error}</div>}
            <p className="wallet-hint">
              Create a new Lightning wallet or restore an existing one.
            </p>

            <div className="spark-options-list">
              {/* Show backup list if backups found */}
              {!checkingBackup && sparkBackups.length > 0 && (
                <>
                  <p className="wallet-section-label">Restore from Nostr</p>
                  {sparkBackups.map((backup) => (
                    <button
                      key={backup.id}
                      className="spark-option-btn highlight"
                      onClick={() => handleRestoreSparkBackup(backup)}
                      disabled={loading}
                    >
                      {loadingAction === `restoring:${backup.id}`
                        ? "Restoring..."
                        : backup.isLegacy
                          ? "Spark Wallet"
                          : `Wallet ${backup.walletId?.slice(0, 8)}`}
                      <span className="backup-found-badge">
                        {new Date(backup.createdAt * 1000).toLocaleDateString()}
                      </span>
                    </button>
                  ))}
                  <div className="wallet-section-divider">
                    <span>or</span>
                  </div>
                </>
              )}
              {checkingBackup && (
                <BackupSearchStatus detail="Checking your relays for a wallet you backed up before. This can take a few seconds." />
              )}
              {!checkingBackup && sparkBackupsChecked && sparkBackups.length === 0 && (
                <div className="nwc-no-backups-row">
                  <span className="wallet-hint" style={{ margin: 0 }}>
                    No saved wallet found on your relays.
                  </span>
                  <button
                    type="button"
                    className="nwc-recheck-link"
                    onClick={scanSparkBackups}
                    disabled={loading}
                  >
                    Check again
                  </button>
                </div>
              )}
              <button
                className={`spark-option-btn${sparkBackups.length === 0 && !checkingBackup ? " primary" : ""}`}
                onClick={handleCreateSpark}
                disabled={loading || checkingBackup}
              >
                {loadingAction === "creating" ? "Creating..." : "Create New Wallet"}
              </button>
              <button
                className="spark-option-btn"
                onClick={() => setView("spark-restore-phrase")}
                disabled={loading || checkingBackup}
              >
                Restore from Recovery Phrase
              </button>
            </div>
          </>
        )}

        {view === "spark-restore-phrase" && (
          <>
            <h2>Restore Wallet</h2>
            {error && <div className="wallet-error">{error}</div>}
            <p className="wallet-hint">
              Enter your 12-word recovery phrase to restore your wallet.
            </p>
            <textarea
              className="wallet-input"
              placeholder="word1 word2 word3 ..."
              value={sparkMnemonic}
              onChange={(e) => setSparkMnemonic(e.target.value)}
              rows={3}
            />
            <div className="wallet-actions">
              <button
                className="wallet-btn secondary"
                onClick={() => {
                  setView("spark-options");
                  setError(null);
                  setSparkMnemonic("");
                }}
              >
                Back
              </button>
              <button
                className="wallet-btn primary"
                onClick={handleImportSpark}
                disabled={!sparkMnemonic.trim() || loading}
              >
                {loading ? "Importing..." : "Import Wallet"}
              </button>
            </div>
          </>
        )}

        {view === "nwc-options" && (
          <>
            <h2 className="nwc-heading">
              <span className="nwc-heading-icon">
                <NwcLogo />
              </span>
              Nostr Wallet Connect
            </h2>
            {error && <div className="wallet-error">{error}</div>}
            <p className="wallet-hint" style={{ marginBottom: "14px" }}>
              Connect any Nostr Wallet Connect (NIP-47) wallet, or restore a
              compatible Nostr backup saved by Words With Zaps, Sidecar,
              zap.cooking, Amethyst, or Wisp.
            </p>

            <div className="spark-options-list">
              {hasNwcWallet && (
                <>
                  <button
                    className="spark-option-btn primary"
                    onClick={handleReconnectNwc}
                    disabled={loading}
                  >
                    {loadingAction === "reconnecting-nwc"
                      ? "Reconnecting..."
                      : "Reconnect Saved NWC Wallet"}
                  </button>
                  <div className="wallet-section-divider">
                    <span>or</span>
                  </div>
                </>
              )}

              {checkingNwcBackups && (
                <BackupSearchStatus detail="Checking your relays for a saved NWC connection. This can take a few seconds." />
              )}

              {!checkingNwcBackups && nwcBackups.length > 0 && (
                <>
                  <div className="nwc-backup-header-row">
                    <p className="wallet-section-label">
                      Restore from Nostr
                    </p>
                    <button
                      type="button"
                      className="nwc-recheck-link"
                      onClick={() => void scanNwcBackups()}
                      disabled={loading}
                    >
                      Refresh
                    </button>
                  </div>
                  {nwcBackups.map((backup) => {
                    const isRestoring =
                      loadingAction === `restoring-nwc:${backup.id}`;
                    const appBadge =
                      backup.alsoInApps.length > 0
                        ? `${backup.sourceApp} +${backup.alsoInApps.length}`
                        : backup.sourceApp;
                    return (
                      <button
                        key={backup.id}
                        className="spark-option-btn highlight nwc-backup-option"
                        onClick={() => handleRestoreNwcBackup(backup)}
                        disabled={loading}
                      >
                        <span className="nwc-backup-option-main">
                          <span className="nwc-backup-option-name">
                            {isRestoring
                              ? "Connecting..."
                              : backup.walletName}
                          </span>
                          <span className="nwc-backup-option-meta">
                            {backup.relayHost &&
                            backup.relayHost !== backup.walletName
                              ? `${backup.relayHost} · `
                              : ""}
                            {new Date(
                              backup.createdAt * 1000,
                            ).toLocaleDateString()}
                          </span>
                        </span>
                        <span className="nwc-source-badge">{appBadge}</span>
                      </button>
                    );
                  })}
                  <div className="wallet-section-divider">
                    <span>or paste connection string</span>
                  </div>
                </>
              )}

              {!checkingNwcBackups && nwcBackups.length === 0 && (
                <div className="nwc-no-backups-row">
                  <span className="wallet-hint" style={{ margin: 0 }}>
                    No compatible NWC backups found on your relays.
                  </span>
                  <button
                    type="button"
                    className="nwc-recheck-link"
                    onClick={() => void scanNwcBackups()}
                    disabled={loading}
                  >
                    Check again
                  </button>
                </div>
              )}
            </div>

            <div className="wallet-section" style={{ marginBottom: "16px" }}>
              <label className="wallet-input-label">
                NWC Connection String
              </label>
              <textarea
                className="wallet-input nwc-uri-input"
                placeholder="nostr+walletconnect://..."
                value={nwcUriInput}
                onChange={(e) => {
                  setNwcUriInput(e.target.value);
                  if (error) setError(null);
                }}
                rows={3}
                disabled={loading}
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
              />
              {nwcUriInput.trim().length > 0 &&
                !isValidNwcUri(nwcUriInput) && (
                  <p className="nwc-uri-invalid">
                    Must be a valid nostr+walletconnect:// URI with pubkey,
                    relay, and secret.
                  </p>
                )}
            </div>

            <div className="wallet-actions">
              <button
                className="wallet-btn secondary"
                onClick={() => {
                  setView("main");
                  setError(null);
                  setNwcUriInput("");
                }}
                disabled={loading}
              >
                Back
              </button>
              <button
                className="wallet-btn primary"
                onClick={handleConnectNwcUri}
                disabled={
                  !nwcUriInput.trim() ||
                  !isValidNwcUri(nwcUriInput) ||
                  loading
                }
              >
                {loadingAction === "connecting-nwc"
                  ? "Connecting..."
                  : "Connect Wallet"}
              </button>
            </div>
          </>
        )}

        {view === "backup" && (
          <>
            <h2>Manage Backups</h2>
            {error && <div className="wallet-error">{error}</div>}
            {backupStatus && (
              <div className="wallet-success">{backupStatus}</div>
            )}

            <p className="wallet-hint" style={{ marginBottom: "16px" }}>
              Backups are encrypted with your Nostr key (NIP-44) and stored on
              relays.
            </p>

            {hasSparkWallet && (
              <div className="wallet-section">
                <h3>Spark Wallet</h3>
                <div className="backup-actions-column">
                  <button
                    className="wallet-btn secondary"
                    onClick={handleViewMnemonic}
                    disabled={loading}
                  >
                    View Recovery Phrase
                  </button>
                  <div className="backup-actions">
                    <button
                      className="wallet-btn secondary"
                      onClick={handleBackupSpark}
                      disabled={loading}
                    >
                      Backup to Nostr
                    </button>
                    <button
                      className="wallet-btn danger"
                      onClick={() => setBackupToDelete("spark")}
                      disabled={loading}
                    >
                      Delete Backup
                    </button>
                  </div>
                </div>
              </div>
            )}

            {(hasNwcWallet || activeWallet?.kind === WalletKind.NWC) && (
              <div className="wallet-section">
                <h3>NWC Wallet</h3>
                {ownNwcBackupStatus.checked && ownNwcBackupStatus.exists && (
                  <p className="nwc-backup-status-note">
                    ✓ Backed up to Nostr
                    {ownNwcBackupStatus.createdAt
                      ? ` on ${new Date(ownNwcBackupStatus.createdAt * 1000).toLocaleDateString()}`
                      : ""}
                  </p>
                )}
                <div className="backup-actions-column">
                  <button
                    className="wallet-btn secondary"
                    onClick={handleViewNwcUri}
                    disabled={loading}
                  >
                    View Connection String
                  </button>
                  <div className="backup-actions">
                    <button
                      className="wallet-btn secondary"
                      onClick={handleBackupNwc}
                      disabled={loading}
                    >
                      {loading ? "Saving..." : "Backup to Nostr"}
                    </button>
                    <button
                      className="wallet-btn danger"
                      onClick={() => setBackupToDelete("nwc")}
                      disabled={
                        loading ||
                        (ownNwcBackupStatus.checked &&
                          !ownNwcBackupStatus.exists)
                      }
                    >
                      Delete Backup
                    </button>
                  </div>
                </div>
                <p className="wallet-hint" style={{ marginTop: "10px" }}>
                  Saved under Words With Zaps&apos; NIP-78 tag so it never
                  overwrites backups from Sidecar, zap.cooking, or Amethyst.
                </p>
              </div>
            )}

            {/* Backup deletion confirmation */}
            {backupToDelete && (
              <div className="backup-confirm-overlay">
                <div className="backup-confirm-modal">
                  <p>
                    {backupToDelete === "nwc"
                      ? "Delete Words With Zaps NWC backup from Nostr relays?"
                      : "Delete Spark wallet backup from Nostr relays?"}
                  </p>
                  <p className="wallet-hint">
                    {backupToDelete === "nwc"
                      ? "Only Words With Zaps' backup will be removed. Backups created by Sidecar, zap.cooking, or Amethyst are untouched."
                      : "You can create a new backup anytime."}
                  </p>
                  <div className="wallet-actions" style={{ marginTop: "16px" }}>
                    <button
                      className="wallet-btn secondary"
                      onClick={() => setBackupToDelete(null)}
                      disabled={loading}
                    >
                      Cancel
                    </button>
                    <button
                      className="wallet-btn danger"
                      onClick={handleConfirmDeleteBackup}
                      disabled={loading}
                    >
                      {loading ? "Deleting..." : "Delete"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* View NWC URI modal */}
            {showNwcUri && viewNwcUri && (
              <div className="backup-confirm-overlay">
                <div className="mnemonic-modal">
                  <h2>NWC Connection String</h2>
                  <div className="nwc-uri-display">{viewNwcUri}</div>
                  <div className="mnemonic-warnings">
                    <p>Keep this connection string secret.</p>
                    <p>Anyone with this URI can spend from this NWC wallet.</p>
                  </div>
                  <div
                    className="wallet-actions"
                    style={{ marginTop: "12px", justifyContent: "stretch" }}
                  >
                    <button
                      className="wallet-btn secondary"
                      onClick={handleCopyNwcUri}
                      style={{ flex: 1 }}
                    >
                      {nwcUriCopied ? "Copied!" : "Copy URI"}
                    </button>
                    <button
                      className="wallet-btn primary"
                      onClick={() => {
                        setShowNwcUri(false);
                        setViewNwcUri(null);
                        setNwcUriCopied(false);
                      }}
                      style={{ flex: 1 }}
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* View mnemonic modal */}
            {showMnemonic && viewMnemonic && (
              <div className="backup-confirm-overlay">
                <div className="mnemonic-modal">
                  <h2>Recovery Phrase</h2>
                  <div className="mnemonic-grid">
                    {viewMnemonic.split(" ").map((word, i) => (
                      <div key={i} className="mnemonic-word">
                        <span className="mnemonic-num">{i + 1}.</span> {word}
                      </div>
                    ))}
                  </div>
                  <div className="mnemonic-warnings">
                    <p>Keep this phrase safe and secret.</p>
                    <p>Anyone with these words can access your funds.</p>
                  </div>
                  {!backupConfirmed && (
                    <label className="wallet-checkbox-label" style={{ marginTop: "12px" }}>
                      <input
                        type="checkbox"
                        onChange={(e) => {
                          if (e.target.checked) markBackupConfirmed();
                        }}
                      />
                      <span>I have saved my recovery phrase</span>
                    </label>
                  )}
                  <button
                    className="wallet-btn primary"
                    onClick={() => {
                      setShowMnemonic(false);
                      setViewMnemonic(null);
                    }}
                    style={{ width: "100%" }}
                  >
                    Close
                  </button>
                </div>
              </div>
            )}

            {!hasSparkWallet &&
              !hasNwcWallet &&
              activeWallet?.kind !== WalletKind.NWC && (
                <div className="backup-actions-column">
                  <p className="wallet-hint" style={{ marginBottom: "8px" }}>
                    No local wallet connected yet. You can restore a compatible
                    wallet backup from Nostr relays:
                  </p>
                  <button
                    className="wallet-btn secondary"
                    onClick={() => {
                      setError(null);
                      setBackupStatus(null);
                      setView("nwc-options");
                    }}
                  >
                    Restore NWC Backup from Nostr
                  </button>
                </div>
              )}
          </>
        )}

        {view === "transactions" && (
          <>
            <h2>Recent Transactions</h2>
            <div className="transactions-list">
              {loadingTransactions && transactions.length === 0 ? (
                <p className="wallet-empty">
                  <Shimmer text="Loading..." />
                </p>
              ) : transactions.length === 0 ? (
                <p className="wallet-empty">No transactions yet</p>
              ) : (
                <>
                  {transactions.map((tx) => {
                    const zapProfile = tx.zapPubkey
                      ? zapProfiles.get(tx.zapPubkey)
                      : undefined;
                    // An auto-converted token leg is a swap inside your own
                    // wallet (sats to USDB or back), not money in or out.
                    const isSwap = Boolean(tx.isSwap);
                    // What arrived names the swap: tokens in means sats
                    // became tokens; sats in means tokens became sats.
                    const unit = tx.asset === "token" ? tx.tokenTicker || "token" : "sats";
                    const swapTitle = isSwap
                      ? tx.type === "incoming"
                        ? `Swapped to ${unit}`
                        : `Swapped from ${unit}`
                      : undefined;
                    // Token rows have no memo as a rule; name what happened.
                    const tokenTitle =
                      tx.asset === "token"
                        ? `${tx.tokenTicker || "Token"} ${tx.type === "incoming" ? "received" : "sent"}`
                        : undefined;
                    const displayDesc =
                      tx.zapComment ||
                      (tx.zapPubkey
                        ? tx.type === "incoming"
                          ? "Zap received"
                          : "Zap sent"
                        : tx.description) ||
                      swapTitle ||
                      tokenTitle ||
                      (tx.type === "incoming" ? "Received" : "Sent");
                    const hasExpandable = tx.zapComment || tx.description;
                    // Only zaps that came to you get a game/opponent label.
                    const zapKind =
                      tx.zapPubkey && tx.type === "incoming"
                        ? zapKindOf({ gameId: tx.zapGameId, pubkey: tx.zapPubkey }, opponents)
                        : "other";

                    return (
                      <div
                        key={tx.id}
                        className={`transaction-item ${expandedTxId === tx.id ? "expanded" : ""} ${hasExpandable ? "has-message" : ""}`}
                        onClick={() =>
                          hasExpandable
                            ? setExpandedTxId(
                                expandedTxId === tx.id ? null : tx.id,
                              )
                            : undefined
                        }
                      >
                        <div className="transaction-icon">
                          {zapProfile ? (
                            <UserAvatar
                              src={zapProfile.picture}
                              className="tx-avatar"
                            />
                          ) : isSwap ? (
                            <span className="tx-swap" aria-label="Swap">⇄</span>
                          ) : tx.type === "incoming" ? (
                            <span className="tx-incoming">↓</span>
                          ) : (
                            <span className="tx-outgoing">↑</span>
                          )}
                        </div>
                        <div className="transaction-info">
                          {zapProfile?.name && (
                            <span className="transaction-name">
                              {zapProfile.name}
                            </span>
                          )}
                          <span className="transaction-description">
                            {displayDesc}
                          </span>
                          <span className="transaction-date">
                            {formatTxTime(tx.timestamp)}
                            <ZapKindBadge kind={zapKind} />
                            {tx.conversionNote && (
                              <span className={`transaction-conversion-badge${isSwap ? " swap" : ""}`}>
                                {tx.conversionNote}
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="transaction-amount">
                          <span
                            className={
                              isSwap
                                ? "amount-swap"
                                : tx.type === "incoming"
                                  ? "amount-incoming"
                                  : "amount-outgoing"
                            }
                          >
                            {isSwap ? "" : tx.type === "incoming" ? "+" : "-"}
                            {tx.asset === "token" && tx.tokenAmountFormatted
                              ? formatTokenTx(tx)
                              : `${tx.amountSats.toLocaleString()} sats`}
                          </span>
                          {tx.asset === "token" && tx.tokenAmountFormatted && (
                            <span
                              className="transaction-unit"
                              title={`${tx.tokenAmountFormatted} ${tx.tokenTicker || ""}`.trim()}
                            >
                              {tx.tokenTicker || "Token"}
                            </span>
                          )}
                          {tx.feesSats !== undefined && tx.feesSats > 0 && (
                            <span className="transaction-fee">
                              Fee: {tx.feesSats} sats
                            </span>
                          )}
                        </div>
                        {expandedTxId === tx.id && hasExpandable && (
                          <div className="transaction-message">
                            <span className="transaction-message-label">
                              Message
                            </span>
                            <span className="transaction-message-text">
                              {tx.zapComment || tx.description}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {hasMoreTransactions && (
                    <button
                      className="wallet-btn secondary load-more-btn"
                      onClick={() => loadTransactions(false)}
                      disabled={loadingTransactions}
                    >
                      {loadingTransactions ? "Loading..." : "Load More"}
                    </button>
                  )}
                </>
              )}
            </div>
          </>
        )}

        {view === "lightning-address" && (
          <>
            <h2>Lightning Address</h2>
            {error && <div className="wallet-error">{error}</div>}
            {backupStatus && (
              <div className="wallet-success">{backupStatus}</div>
            )}

            {/* Current Wallet Addresses */}
            <div className="wallet-section">
              <h3>Wallet Addresses</h3>

              {/* Spark wallet address */}
              {hasSparkWallet && (
                <div className="ln-address-item">
                  <div className="ln-address-wallet">
                    <div className="wallet-item-icon spark">
                      <SparkLogo />
                    </div>
                    <span>Spark Wallet</span>
                  </div>
                  {sparkLnAddressLoading ? (
                    <p className="wallet-hint" style={{ margin: "8px 0 0" }}>
                      Loading...
                    </p>
                  ) : sparkLnAddress ? (
                    <div className="ln-address-value">
                      <span className="ln-address-text">{sparkLnAddress}</span>
                      {sparkLnAddress.endsWith("@breez.tips") && (
                        <button
                          className="wallet-btn-small danger"
                          onClick={() => setLnAddressToDelete(true)}
                          disabled={loading}
                          title="Delete address"
                          aria-label="Delete address"
                        >
                          <span className="btn-label">Delete</span>
                          <span className="btn-icon" aria-hidden="true">
                            &times;
                          </span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="ln-address-setup">
                      <div className="ln-address-input-row">
                        <input
                          type="text"
                          className="ln-address-input"
                          placeholder="username"
                          value={newUsername}
                          onChange={(e) =>
                            setNewUsername(
                              e.target.value
                                .toLowerCase()
                                .replace(/[^a-z0-9]/g, ""),
                            )
                          }
                          disabled={loading}
                        />
                        <span className="ln-address-domain">@breez.tips</span>
                      </div>
                      {checkingUsername && (
                        <span className="ln-address-status checking">
                          Checking...
                        </span>
                      )}
                      {!checkingUsername &&
                        usernameAvailable === true &&
                        newUsername && (
                          <span className="ln-address-status available">
                            Available!
                          </span>
                        )}
                      {!checkingUsername &&
                        usernameAvailable === false &&
                        newUsername && (
                          <span className="ln-address-status taken">
                            Already taken
                          </span>
                        )}
                      <button
                        className="wallet-btn primary"
                        onClick={handleRegisterLightningAddress}
                        disabled={
                          loading || !newUsername.trim() || !usernameAvailable
                        }
                        style={{ marginTop: "8px" }}
                      >
                        {loading ? "Registering..." : "Register Address"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Profile Lightning Address */}
            <div className="wallet-section">
              <h3>Nostr Profile Address</h3>
              <p className="wallet-hint" style={{ marginBottom: "12px" }}>
                This is the lightning address shown on your Nostr profile for
                receiving zaps.
              </p>

              {/* Show update option if active wallet has an address different from profile */}
              {(() => {
                const activeAddr = getActiveWalletLightningAddress();
                const needsUpdate =
                  activeAddr && activeAddr !== profileLnAddress;

                if (needsUpdate) {
                  return (
                    <div className="ln-address-update">
                      <button
                        className="wallet-btn primary"
                        onClick={() =>
                          handleUpdateProfileLightningAddress(activeAddr)
                        }
                        disabled={loading}
                        style={{ width: "100%" }}
                      >
                        {loading ? "Updating..." : "Update Profile"}
                      </button>
                    </div>
                  );
                }

                if (!profileLnAddress && !activeAddr) {
                  return (
                    <p className="wallet-hint">
                      Set up a lightning address above to update your profile.
                    </p>
                  );
                }

                if (profileLnAddress === activeAddr) {
                  return (
                    <p className="ln-address-match">
                      ✓ Profile matches your active wallet
                    </p>
                  );
                }

                return null;
              })()}
            </div>

            {/* Delete confirmation modal */}
            {lnAddressToDelete && (
              <div className="backup-confirm-overlay">
                <div className="backup-confirm-modal">
                  <p>Delete your @breez.tips lightning address?</p>
                  <p className="wallet-hint">
                    You can register a new one anytime.
                  </p>
                  <div className="wallet-actions" style={{ marginTop: "16px" }}>
                    <button
                      className="wallet-btn secondary"
                      onClick={() => setLnAddressToDelete(false)}
                      disabled={loading}
                    >
                      Cancel
                    </button>
                    <button
                      className="wallet-btn danger"
                      onClick={handleDeleteLightningAddress}
                      disabled={loading}
                    >
                      {loading ? "Deleting..." : "Delete"}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {view === "funds" && (() => {
          const isBC = !activeWallet && bitcoinConnectConnected;
          const isNwc = activeWallet?.kind === WalletKind.NWC;
          const hideSend = isBC || (isNwc && !nwcCapabilities.pay);
          const hideReceive = isNwc && !nwcCapabilities.receive;
          const initialSubView: FundsSubView =
            isBC || (isNwc && !nwcCapabilities.pay && nwcCapabilities.receive)
              ? "receive"
              : isNwc && nwcCapabilities.pay && !nwcCapabilities.receive
                ? "send"
                : "main";
          const fundsTitle = isBC
            ? "Top Up"
            : isNwc
              ? nwcCapabilities.pay && nwcCapabilities.receive
                ? "Manage Funds"
                : nwcCapabilities.receive
                  ? "Top Up"
                  : "Send"
              : "Manage Funds";

          return (
            <FundsView
              balance={state.balance}
              usdbBalanceFormatted={state.usdbBalanceFormatted}
              usdbBalanceRaw={state.usdbBalanceRaw}
              stableBalanceActive={Boolean(state.stableBalanceActive)}
              isSparkWallet={activeWallet?.kind === WalletKind.SPARK}
              lightningAddress={
                isBC
                  ? bitcoinConnectLightningAddress
                  : getActiveWalletLightningAddress()
              }
              initialSubView={initialSubView}
              hideSend={hideSend}
              hideReceive={hideReceive}
              title={fundsTitle}
              onBack={() => setView("main")}
              onBalanceChange={() => refreshBalance(true)}
              onToast={onToast}
            />
          );
        })()}
      </div>
    </div>
  );
}

export default WalletSettings;
