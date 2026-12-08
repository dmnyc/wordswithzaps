import { useEffect, useMemo, useRef, useState } from "react";
import {
  getShareToNostrDefault,
  setShareToNostrDefault,
  getShareMethodDefault,
  setShareMethodDefault,
  getSaveShareSettingDefault,
  setSaveShareSettingDefault,
  getZapNudgeDefaultAmount,
  setZapNudgeDefaultAmount,
} from "../settings/appSettings";
import { nip19 } from "nostr-tools";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import type { GameThreadState, ShareMode } from "../nostr/share";
import "./ZapNudgeModal.css";

const HEX_64_RE = /^[0-9a-f]{64}$/i;

function validateNoteId(input: string): string | null {
  if (!input) return null;
  try {
    if (input.startsWith("note1")) {
      const decoded = nip19.decode(input);
      if (decoded.type !== "note") return "Not a valid note identifier.";
      return null;
    }
    if (input.startsWith("nevent1")) {
      const decoded = nip19.decode(input);
      if (decoded.type !== "nevent") return "Not a valid nevent identifier.";
      return null;
    }
    if (HEX_64_RE.test(input)) return null;
    return "Enter a note1..., nevent1..., or 64-char hex event ID.";
  } catch {
    return "Invalid identifier.";
  }
}

type ShareOption = { value: ShareMode; label: string };

interface ZapNudgeModalProps {
  open: boolean;
  word: string;
  points: number;
  myScore: number;
  opponentScore: number;
  opponentLabel: string;
  walletConnected: boolean;
  zapsDisabled: boolean;
  sharePreviewTextPublic: string;
  sharePreviewTextPrivate: string;
  gameThread?: GameThreadState | null;
  loadingThread?: boolean;
  onConfirm: (options: {
    zapAmount: number;
    shareMode: ShareMode;
    replyTo?: string;
  }) => void | Promise<void>;
  onClose: () => void;
  onOpenWalletSettings?: () => void;
}

const PRESET_AMOUNTS = [21, 50, 100, 500];
const SHARE_OPTIONS: ShareOption[] = [
  { value: "public-thread", label: "Game thread (reply)" },
  { value: "public", label: "New public post" },
  { value: "public-reply", label: "Reply to specific note" },
  { value: "none", label: "Don't share" },
  { value: "private", label: "Direct message (less reliable)" },
  // { value: "private-dm", label: "Giftwrap DM (More secure, less compatible)" }, // TODO: re-enable once NIP-17 client compatibility is resolved
];

export function ZapNudgeModal({
  open,
  word,
  points,
  myScore,
  opponentScore,
  opponentLabel,
  walletConnected,
  zapsDisabled,
  sharePreviewTextPublic,
  sharePreviewTextPrivate,
  gameThread,
  loadingThread,
  onConfirm,
  onClose,
  onOpenWalletSettings,
}: ZapNudgeModalProps) {
  useBodyScrollLock(open);
  const [selectedAmount, setSelectedAmount] = useState<number | "custom" | 0>(
    getZapNudgeDefaultAmount(),
  );
  const [customAmount, setCustomAmount] = useState(() => {
    const saved = getZapNudgeDefaultAmount();
    return saved > 0 && !PRESET_AMOUNTS.includes(saved) ? String(saved) : "";
  });
  const [shareMode, setShareMode] = useState<ShareMode>(() => {
    if (!getShareToNostrDefault()) return "none";
    const saved = getShareMethodDefault();
    return saved === "private-dm" ? "public-thread" : saved;
  });
  const [replyTo, setReplyTo] = useState("");
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const shareMenuRef = useRef<HTMLDivElement | null>(null);
  const [saveShareSetting, setSaveShareSetting] = useState(() =>
    getSaveShareSettingDefault(),
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    if (open) {
      setShareMenuOpen(false);
      setIsSubmitting(false);
      setReplyTo("");
      const saved = getZapNudgeDefaultAmount();
      setSelectedAmount(
        saved > 0 && !PRESET_AMOUNTS.includes(saved) ? "custom" : saved,
      );
      setCustomAmount(
        saved > 0 && !PRESET_AMOUNTS.includes(saved) ? String(saved) : "",
      );
      setSaveShareSetting(getSaveShareSettingDefault());
      if (!getShareToNostrDefault()) {
        setShareMode("none");
      } else {
        const savedMethod = getShareMethodDefault();
        setShareMode(
          savedMethod === "private-dm" ? "public-thread" : savedMethod,
        );
      }
    }
  }, [open]);

  const customAmountValue = useMemo(() => {
    const parsed = parseInt(customAmount, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }, [customAmount]);

  const resolvedZapAmount = useMemo(() => {
    if (zapsDisabled || !walletConnected) return 0;
    if (selectedAmount === "custom") return customAmountValue;
    return selectedAmount;
  }, [customAmountValue, selectedAmount, walletConnected, zapsDisabled]);

  const customAmountInvalid =
    selectedAmount === "custom" && customAmountValue <= 0;
  const hasZap = resolvedZapAmount > 0;
  const hasShare = shareMode !== "none";
  const shareLabel =
    SHARE_OPTIONS.find((option) => option.value === shareMode)?.label ||
    "Don't share";
  const confirmLabel = useMemo(() => {
    if (hasZap && hasShare) return "Share & Zap";
    if (hasZap && !hasShare) return "Zap";
    if (!hasZap && hasShare) return "Share";
    return "Done";
  }, [hasShare, hasZap]);
  const sharePreviewText =
    shareMode === "private" || shareMode === "private-dm"
      ? sharePreviewTextPrivate
      : sharePreviewTextPublic;
  const isPublicMode =
    shareMode === "public-thread" ||
    shareMode === "public" ||
    shareMode === "public-reply";
  const replyToError = useMemo(
    () => (shareMode === "public-reply" ? validateNoteId(replyTo) : null),
    [shareMode, replyTo],
  );
  const replyInvalid =
    shareMode === "public-reply" && (!replyTo || replyToError !== null);

  useEffect(() => {
    if (!saveShareSetting) return;
    if (shareMode === "none") {
      setShareToNostrDefault(false);
      return;
    }
    setShareToNostrDefault(true);
    setShareMethodDefault(shareMode);
  }, [shareMode, saveShareSetting]);

  useEffect(() => {
    const amount =
      selectedAmount === "custom" ? customAmountValue : selectedAmount;
    if (amount >= 0) {
      setZapNudgeDefaultAmount(amount);
    }
  }, [customAmountValue, selectedAmount]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!shareMenuOpen) return;

    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (!shareMenuRef.current) return;
      if (!shareMenuRef.current.contains(event.target as Node)) {
        setShareMenuOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShareMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [shareMenuOpen]);

  useEffect(() => {
    if (isSubmitting && shareMenuOpen) {
      setShareMenuOpen(false);
    }
  }, [isSubmitting, shareMenuOpen]);

  if (!open) return null;

  return (
    <div className="zap-modal-overlay">
      <div className="zap-modal">
        <button
          className="zap-modal-close"
          onClick={onClose}
          aria-label="Close"
          disabled={isSubmitting}
        >
          &times;
        </button>
        <h2>Share & Zap</h2>
        <div className="zap-summary">
          <div className="zap-summary-word">{word || "Your move"}</div>
          <div className="zap-summary-points">
            {points} point{points === 1 ? "" : "s"}
          </div>
          <div className="zap-summary-scores">
            <div>
              <span className="zap-summary-label">You</span>
              <span className="zap-summary-value">{myScore}</span>
            </div>
            <div>
              <span className="zap-summary-label">{opponentLabel}</span>
              <span className="zap-summary-value">{opponentScore}</span>
            </div>
          </div>
        </div>

        <div className="zap-section">
          <h3>Nudge opponent with a zap?</h3>
          {zapsDisabled ? (
            <p className="zap-hint">Gameplay zaps are disabled.</p>
          ) : !walletConnected ? (
            <div className="zap-wallet-cta">
              <p className="zap-hint">Connect a wallet to send a zap.</p>
              {onOpenWalletSettings && (
                <button
                  className="zap-btn tertiary"
                  type="button"
                  onClick={onOpenWalletSettings}
                  disabled={isSubmitting}
                >
                  Open Wallet Settings
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="zap-amounts">
                <button
                  className={`zap-amount-btn ${selectedAmount === 0 ? "active" : ""}`}
                  onClick={() => setSelectedAmount(0)}
                  type="button"
                  disabled={isSubmitting}
                >
                  No zap
                </button>
                {PRESET_AMOUNTS.map((amount) => (
                  <button
                    key={amount}
                    className={`zap-amount-btn ${selectedAmount === amount ? "active" : ""}`}
                    onClick={() => setSelectedAmount(amount)}
                    type="button"
                    disabled={isSubmitting}
                  >
                    {amount}
                  </button>
                ))}
                <button
                  className={`zap-amount-btn ${selectedAmount === "custom" ? "active" : ""}`}
                  onClick={() => setSelectedAmount("custom")}
                  type="button"
                  disabled={isSubmitting}
                >
                  Custom
                </button>
              </div>
              {selectedAmount === "custom" && (
                <div className="zap-custom-row">
                  {customAmountInvalid && (
                    <span className="zap-custom-error">
                      Enter a zap amount.
                    </span>
                  )}
                  <input
                    className="zap-custom-input"
                    type="number"
                    min={1}
                    placeholder="Custom sats"
                    value={customAmount}
                    disabled={isSubmitting}
                    onChange={(event) =>
                      setCustomAmount(event.target.value.slice(0, 6))
                    }
                  />
                </div>
              )}
            </>
          )}
        </div>

        <div className="zap-share-stack">
          <h3>Share</h3>
          <div className="zap-share-dropdown" ref={shareMenuRef}>
            <button
              className="zap-share-trigger"
              type="button"
              aria-haspopup="listbox"
              aria-expanded={shareMenuOpen}
              onClick={() => setShareMenuOpen((prev) => !prev)}
              disabled={isSubmitting}
            >
              <span>{shareLabel}</span>
              <span className="zap-share-caret" aria-hidden="true">
                ▾
              </span>
            </button>
            {shareMenuOpen && !isSubmitting && (
              <div className="zap-share-menu" role="listbox">
                {SHARE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={shareMode === option.value}
                    className={`zap-share-option ${shareMode === option.value ? "active" : ""}`}
                    onClick={() => {
                      setShareMode(option.value);
                      setShareMenuOpen(false);
                    }}
                    disabled={isSubmitting}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {shareMode !== "none" && (
          <div className="zap-preview">
            <div className="zap-preview-title">
              {shareMode === "public-thread"
                ? gameThread
                  ? "Game thread reply preview"
                  : "Game thread post preview"
                : isPublicMode
                  ? "Public note preview"
                  : "DM preview"}
            </div>
            {shareMode === "public-thread" && (
              <div className="zap-thread-status">
                {gameThread
                  ? `Replying in this game's thread (${gameThread.postCount} ${gameThread.postCount === 1 ? "post" : "posts"} so far)`
                  : loadingThread
                    ? "Checking for existing game thread..."
                    : "Starts a new game thread — future turns will reply here"}
              </div>
            )}
            <pre className="zap-preview-content">{sharePreviewText}</pre>
            {shareMode === "public-reply" && (
              <div className="zap-reply-to">
                <label className="zap-reply-to-label" htmlFor="reply-to-input">
                  Reply to note ID
                </label>
                <input
                  id="reply-to-input"
                  className={`zap-reply-to-input${replyTo && replyToError ? " invalid" : ""}`}
                  type="text"
                  placeholder="note1..., nevent1..., or hex event ID"
                  value={replyTo}
                  onChange={(e) => setReplyTo(e.target.value.trim())}
                  disabled={isSubmitting}
                />
                {replyTo && replyToError && (
                  <span className="zap-reply-to-error">{replyToError}</span>
                )}
              </div>
            )}
          </div>
        )}

        <div className="zap-actions">
          <label className="zap-save-setting">
            <input
              type="checkbox"
              checked={saveShareSetting}
              disabled={isSubmitting}
              onChange={() => {
                setSaveShareSetting((prev) => {
                  const next = !prev;
                  setSaveShareSettingDefault(next);
                  if (next) {
                    if (shareMode === "none") {
                      setShareToNostrDefault(false);
                    } else {
                      setShareToNostrDefault(true);
                      setShareMethodDefault(shareMode);
                    }
                  }
                  return next;
                });
              }}
            />
            <span>Save share setting</span>
          </label>
          <button
            className="zap-btn primary"
            disabled={isSubmitting || replyInvalid}
            onClick={() => {
              if (isSubmitting || replyInvalid) return;
              setIsSubmitting(true);
              Promise.resolve(
                onConfirm({
                  zapAmount: customAmountInvalid ? 0 : resolvedZapAmount,
                  shareMode,
                  replyTo:
                    shareMode === "public-reply" && replyTo
                      ? replyTo
                      : undefined,
                }),
              )
                .catch(() => {
                  // Errors handled by parent.
                })
                .finally(() => {
                  if (isMountedRef.current) {
                    setIsSubmitting(false);
                  }
                });
            }}
          >
            {isSubmitting ? "Sending..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ZapNudgeModal;
