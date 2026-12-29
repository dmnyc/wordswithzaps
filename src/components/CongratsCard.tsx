import { useEffect, useRef, useState } from "react";
import { TbChevronDown } from "react-icons/tb";
import { congratsZapMessage, type MoveHighlights } from "../utils/achievements";
import { formatTurnZapComment } from "../utils/turnShareText";
import { displayUrl } from "../utils/displayUrl";
import { BINGO_BONUS } from "../engine/constants";
import { bonusKind } from "../utils/moveCard";
import AmountInput from "./AmountInput";
import Modal from "./Modal";
import "./CongratsCard.css";

interface CongratsCardProps {
  open: boolean;
  highlights: MoveHighlights;
  opponentName: string;
  walletConnected: boolean;
  /** Their profile has no Lightning address. */
  opponentNoZaps?: boolean;
  gameLink: string;
  /** Resolves to whether the zap was sent. */
  onZap: (amount: number, message: string) => Promise<boolean>;
  onClose: () => void;
  onOpenWalletSettings?: () => void;
}

const PRESET_AMOUNTS = [21, 50, 100, 500];

/** How long "Zap sent!" shows before the card closes. */
const SENT_CLOSE_MS = 1200;

/** Every bonus the move earned, and a small form to zap it. */
export function CongratsCard({
  open,
  highlights,
  opponentName,
  walletConnected: hasWallet,
  opponentNoZaps = false,
  gameLink,
  onZap,
  onClose,
  onOpenWalletSettings,
}: CongratsCardProps) {
  const [amount, setAmount] = useState<number | "custom">(PRESET_AMOUNTS[0]);
  const [customAmount, setCustomAmount] = useState("");
  const [message, setMessage] = useState(() => congratsZapMessage(highlights));
  const [editing, setEditing] = useState(false);
  const customInputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const busy = status !== "idle";
  const walletConnected = hasWallet && !opponentNoZaps;
  const sats = amount === "custom" ? parseInt(customAmount, 10) || 0 : amount;

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (status !== "sent") return;
    const timer = window.setTimeout(() => onCloseRef.current(), SENT_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [status]);

  const send = async () => {
    if (sats <= 0 || busy) return;
    setStatus("sending");
    const sent = await onZap(sats, message).catch(() => false);
    setStatus(sent ? "sent" : "idle");
  };

  const footer = walletConnected ? (
    <button
      type="button"
      className="congrats-main-btn"
      onClick={send}
      disabled={sats <= 0 || busy}
    >
      {status === "sent" ? (
        "Zap sent!"
      ) : status === "sending" ? (
        "Sending..."
      ) : (
        <>
          <img src="/assets/bolt.svg" alt="" />
          {sats > 0 ? `Zap ${sats} ${sats === 1 ? "sat" : "sats"}` : "Zap"}
        </>
      )}
    </button>
  ) : onOpenWalletSettings && !opponentNoZaps ? (
    <button type="button" className="congrats-main-btn" onClick={onOpenWalletSettings}>
      Connect a wallet to zap
    </button>
  ) : (
    <button type="button" className="congrats-main-btn quiet" onClick={onClose}>
      Close
    </button>
  );

  return (
    <Modal
      open={open}
      title="Nice move!"
      titleClassName="title-yellow"
      className="congrats-card"
      onClose={onClose}
      footer={footer}
    >
      <div className="congrats-move">
        <div className="congrats-name">{opponentName}</div>
        <div className="congrats-word">{highlights.word}</div>
        <div className="congrats-score">{highlights.score} points</div>
      </div>
      <ul className="congrats-bonuses">
        {highlights.zapathon && <li>Zapathon +{BINGO_BONUS}</li>}
        {highlights.zapSquarePoints > 0 && <li>Zap square +{highlights.zapSquarePoints}</li>}
        {highlights.bonusWords.map((word) => (
          <li key={word} className={`kind-${bonusKind(word)}`}>
            {word === highlights.word ? "Bonus word" : word} 2×
          </li>
        ))}
        {highlights.doubleWord && <li>Double word 2×</li>}
      </ul>

      {walletConnected && (
        <>
          <div className="congrats-amounts">
            {PRESET_AMOUNTS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={amount === preset ? "active" : ""}
                aria-pressed={amount === preset}
                onClick={() => setAmount(preset)}
                disabled={busy}
              >
                <img src="/assets/bolt-yellow.svg" alt="" />
                {preset}
              </button>
            ))}
            {amount === "custom" ? (
              <AmountInput
                ref={customInputRef}
                className="congrats-custom"
                placeholder="sats"
                aria-label="Custom zap amount in sats"
                value={customAmount}
                onValueChange={setCustomAmount}
                disabled={busy}
              />
            ) : (
              <button
                type="button"
                className="congrats-custom"
                onClick={() => {
                  setAmount("custom");
                  requestAnimationFrame(() => customInputRef.current?.focus());
                }}
                disabled={busy}
              >
                Custom
              </button>
            )}
          </div>
          {/* The zap's text as it's sent, with the game link cut short. */}
          <p className="congrats-message">
            {formatTurnZapComment(message, displayUrl(gameLink))}
          </p>
          <button
            type="button"
            className="congrats-edit"
            aria-expanded={editing}
            onClick={() => setEditing(!editing)}
          >
            Edit message
            <TbChevronDown aria-hidden="true" />
          </button>
          {editing && (
            <textarea
              className="congrats-message-input"
              rows={2}
              aria-label="Zap message"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              disabled={busy}
            />
          )}
        </>
      )}
    </Modal>
  );
}

export default CongratsCard;
