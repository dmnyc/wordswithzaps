import { useEffect, useMemo, useState } from "react";
import { nip19 } from "nostr-tools";
import {
  setShareToNostrDefault,
  setShareMethodDefault,
  type ShareMethod,
  getSaveShareSettingDefault,
  setSaveShareSettingDefault,
} from "../settings/appSettings";
import type { DecayInfo } from "../utils/gameDecay";
import { canDeclareAbandoned } from "../utils/gameDecay";
import type { GameThreadState, ShareMode } from "../nostr/share";
import Modal from "./Modal";
import { SharePreviewBody, ShareToggle, savedTurnShareMode } from "./ShareControls";
import "./NudgeModal.css";

const PRESET_AMOUNTS = [21];

interface NudgeModalProps {
  open: boolean;
  opponentName: string;
  opponentPubkey: string;
  gameId: string;
  gameLink: string;
  updatedAt: number;
  decay: DecayInfo;
  walletConnected: boolean;
  gameThread?: GameThreadState | null;
  loadingThread?: boolean;
  onZap: (params: {
    recipientPubkey: string;
    amountSats: number;
    gameId: string;
    moveDescription: string;
  }) => Promise<unknown>;
  onConfirm: (options: {
    zapAmount: number;
    shareMode: ShareMode;
    replyTo?: string;
    publicMessage: string;
    /** Comment sent with the zap: the editable message plus the game link. */
    zapComment: string;
  }) => void | Promise<void>;
  onDeclareAbandoned?: () => void;
  onClose: () => void;
  onOpenWalletSettings?: () => void;
}

export function NudgeModal({
  open,
  opponentName,
  opponentPubkey,
  gameLink,
  updatedAt,
  decay,
  walletConnected,
  gameThread,
  loadingThread,
  onConfirm,
  onDeclareAbandoned,
  onClose,
  onOpenWalletSettings,
}: NudgeModalProps) {
  const [selectedAmount, setSelectedAmount] = useState<number | "custom">(21);
  const [customAmount, setCustomAmount] = useState("");
  const [shareMode, setShareMode] = useState<ShareMode>(savedTurnShareMode);
  const [saveShareSetting, setSaveShareSetting] = useState(() =>
    getSaveShareSettingDefault(),
  );
  const [isSubmitting] = useState(false);
  // null until edited, so the default text follows the idle time.
  const [zapMessageDraft, setZapMessageDraft] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSaveShareSetting(getSaveShareSettingDefault());
      setShareMode(savedTurnShareMode());
      setZapMessageDraft(null);
    }
  }, [open]);

  const customAmountValue = useMemo(() => {
    const parsed = parseInt(customAmount, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [customAmount]);

  const resolvedAmount = useMemo(() => {
    if (selectedAmount === "custom") return customAmountValue;
    return selectedAmount;
  }, [selectedAmount, customAmountValue]);

  const customAmountInvalid =
    selectedAmount === "custom" && customAmountValue <= 0;

  const abandonable = canDeclareAbandoned(updatedAt);

  const waitLabel =
    decay.ageDays === 1
      ? "1 day"
      : decay.ageDays < 7
        ? `${decay.ageDays} days`
        : decay.ageDays < 14
          ? `${Math.floor(decay.ageDays / 7)} week${Math.floor(decay.ageDays / 7) > 1 ? "s" : ""}`
          : `${Math.floor(decay.ageDays / 7)}+ weeks`;

  const opponentNpub = useMemo(() => {
    try {
      return nip19.npubEncode(opponentPubkey);
    } catch {
      return opponentPubkey;
    }
  }, [opponentPubkey]);

  const publicMessage = `Hey nostr:${opponentNpub}, it's been ${waitLabel}. Don't forget to play your turn on #WordsWithZaps!\n\n${gameLink}`;
  const defaultZapMessage = `Hey, it's been ${waitLabel}. Don't forget to play your turn on #WordsWithZaps!`;
  const zapMessage = zapMessageDraft ?? defaultZapMessage;
  // The game link goes last so a wallet that shortens zap comments cuts it first.
  const zapComment = zapMessage.trim()
    ? `${zapMessage.trim()}\n\n${gameLink}`
    : gameLink;

  const publicPreview = `Hey ${opponentName}, it's been ${waitLabel}. Don't forget to play your turn on #WordsWithZaps!\n\n${gameLink}`;

  const hasZap = walletConnected && resolvedAmount > 0;
  const hasShare = shareMode !== "none";

  const confirmLabel = useMemo(() => {
    if (hasZap && hasShare) return "Zap & Send";
    if (hasZap && !hasShare) return "Send Zap";
    if (!hasZap && hasShare) return "Send Nudge";
    return "Done";
  }, [hasShare, hasZap]);

  // Persist share settings
  useEffect(() => {
    if (!saveShareSetting) return;
    if (shareMode === "none") {
      setShareToNostrDefault(false);
      return;
    }
    setShareToNostrDefault(true);
    setShareMethodDefault(shareMode as ShareMethod);
  }, [shareMode, saveShareSetting]);

  const handleConfirm = () => {
    if (isSubmitting) return;
    if (confirmLabel === "Done") {
      onClose();
      return;
    }
    // Close immediately — zap and share run in the background
    onConfirm({
      zapAmount: customAmountInvalid ? 0 : hasZap ? resolvedAmount : 0,
      shareMode,
      publicMessage,
      zapComment,
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      title="Send a Nudge"
      onClose={onClose}
      className="nudge-modal"
    >
      <div className="nudge-content">
        <p className="nudge-waiting">
          <strong>{opponentName}</strong> has been idle for{" "}
          <span className={`nudge-time ${decay.tier}`}>{waitLabel}</span>
        </p>

        {walletConnected ? (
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
                  <img
                    src="/assets/bolt-yellow.svg"
                    alt=""
                    className="nudge-bolt"
                  />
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
                  <span className="zap-custom-error">Enter a zap amount.</span>
                )}
                <input
                  className="zap-custom-input"
                  type="number"
                  min={1}
                  placeholder="Custom sats"
                  value={customAmount}
                  onChange={(e) => setCustomAmount(e.target.value.slice(0, 6))}
                  disabled={isSubmitting}
                />
              </div>
            )}
            {selectedAmount !== 0 && (
              <label className="nudge-zap-message">
                <span className="nudge-zap-message-label">Zap message</span>
                <textarea
                  className="nudge-zap-message-input"
                  rows={2}
                  maxLength={200}
                  value={zapMessage}
                  onChange={(e) => setZapMessageDraft(e.target.value)}
                  disabled={isSubmitting}
                />
                <span className="nudge-zap-message-hint">
                  The game link is added after your message.
                </span>
              </label>
            )}
          </>
        ) : onOpenWalletSettings ? (
          <div className="nudge-wallet-cta">
            <p className="nudge-hint">
              Connect a wallet to include a zap with your nudge.
            </p>
            <button
              className="nudge-btn secondary"
              type="button"
              onClick={onOpenWalletSettings}
              disabled={isSubmitting}
            >
              Connect Wallet
            </button>
          </div>
        ) : null}

        <div className="nudge-share-stack">
          <h3>Share</h3>
          <ShareToggle value={shareMode} onChange={setShareMode} disabled={isSubmitting} />
        </div>

        {shareMode !== "none" && (
          <div className="nudge-preview">
            <div className="nudge-preview-title">
              {gameThread ? "Game thread reply preview" : "Game thread post preview"}
            </div>
            <div className="nudge-thread-status">
              {gameThread
                ? `Replying in this game's thread (${gameThread.postCount} ${gameThread.postCount === 1 ? "post" : "posts"} so far)`
                : loadingThread
                  ? "Checking for existing game thread..."
                  : "Starts a new game thread — future turns will reply here"}
            </div>
            <SharePreviewBody text={publicPreview} contentClassName="nudge-preview-content" />
          </div>
        )}

        <div className="nudge-actions">
          <label className="nudge-save-setting">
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
                      setShareMethodDefault(shareMode as ShareMethod);
                    }
                  }
                  return next;
                });
              }}
            />
            <span>Save share setting</span>
          </label>
          <button
            className="nudge-btn primary"
            onClick={handleConfirm}
            disabled={isSubmitting}
          >
            {confirmLabel}
          </button>
        </div>

        {abandonable && onDeclareAbandoned && (
          <div className="nudge-abandon">
            <p className="nudge-abandon-hint">
              This game has been idle for {waitLabel}. You can declare it
              abandoned — neither player wins or loses.
            </p>
            <button
              className="nudge-btn abandon"
              onClick={onDeclareAbandoned}
              disabled={isSubmitting}
            >
              Declare Abandoned
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

export default NudgeModal;
