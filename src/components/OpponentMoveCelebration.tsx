import { useCallback, useEffect, useRef, useState } from "react";
import { isBigMove, type MoveHighlights } from "../utils/achievements";
import { presenceClass, usePresence } from "../hooks/usePresence";
import { ZAPATHON_CELEBRATION_MS, ZapathonCelebration } from "./Celebrations";
import ZapSquareCelebration, { ZAP_SQUARE_CELEBRATION_MS } from "./ZapSquareCelebration";
import BonusWordCelebration from "./BonusWordCelebration";
import CongratsCard from "./CongratsCard";
import "./OpponentMoveCelebration.css";

interface OpponentMoveCelebrationProps {
  highlights: MoveHighlights;
  opponentName: string;
  /** Computer opponents: play the animation and stop there. */
  animationOnly?: boolean;
  walletConnected: boolean;
  /** Their profile has no Lightning address. */
  opponentNoZaps?: boolean;
  /** Added after the zap message when it's sent. */
  gameLink: string;
  /** Resolves to whether the zap was sent. */
  onZap: (amount: number, message: string) => Promise<boolean>;
  onDone: () => void;
  onOpenWalletSettings?: () => void;
}

type Step = "zapathon" | "zap-square" | "bonus-word" | "banner" | "card" | "done";

/** How long the banner stays up while the page is in view. */
const BANNER_MS = 8000;
const EXIT_MS = 250;

/** The same order as my own moves: a Zapathon outranks the zap square burst. */
function stepsFor(h: MoveHighlights, animationOnly: boolean): Step[] {
  if (!isBigMove(h)) return animationOnly ? ["done"] : ["banner", "done"];
  const steps: Step[] = [];
  if (h.zapathon) steps.push("zapathon");
  else if (h.zapSquarePoints > 0) steps.push("zap-square");
  if (h.bonusWords.length > 0) steps.push("bonus-word");
  if (!animationOnly) steps.push("card");
  return [...steps, "done"];
}

/**
 * An opponent's good move: the animation I'd get for it myself, with their
 * name, then a small card to zap them. Good moves without an animation get a
 * banner with a zap button.
 */
export function OpponentMoveCelebration({
  highlights,
  opponentName,
  animationOnly = false,
  walletConnected,
  opponentNoZaps = false,
  gameLink,
  onZap,
  onDone,
  onOpenWalletSettings,
}: OpponentMoveCelebrationProps) {
  const [steps] = useState(() => stepsFor(highlights, animationOnly));
  const [index, setIndex] = useState(0);
  const [cardFromBanner, setCardFromBanner] = useState(false);
  const [closing, setClosing] = useState(false);
  const step: Step = cardFromBanner ? "card" : steps[index];
  const next = useCallback(() => setIndex((i) => i + 1), []);

  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    if (step === "done") {
      onDoneRef.current();
      return;
    }
    const ms =
      step === "zapathon"
        ? ZAPATHON_CELEBRATION_MS
        : step === "zap-square"
          ? ZAP_SQUARE_CELEBRATION_MS
          : null;
    if (ms === null) return;
    const timer = window.setTimeout(next, ms);
    return () => window.clearTimeout(timer);
  }, [step, next]);

  // Let the card or banner animate out before it's removed.
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => onDoneRef.current(), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [closing]);
  const close = useCallback(() => setClosing(true), []);

  // Anonymous players have no wallet and can't set one up.
  const canZap = !opponentNoZaps && (walletConnected || Boolean(onOpenWalletSettings));

  switch (step) {
    case "zapathon":
      return <ZapathonCelebration player={opponentName} />;
    case "zap-square":
      return <ZapSquareCelebration points={highlights.zapSquarePoints} player={opponentName} />;
    case "bonus-word":
      return (
        <BonusWordStep
          words={highlights.bonusWords}
          points={highlights.score}
          player={opponentName}
          onExited={next}
        />
      );
    case "banner":
      return (
        <MoveBanner
          open={!closing}
          highlights={highlights}
          opponentName={opponentName}
          onZap={canZap ? () => setCardFromBanner(true) : undefined}
          onClose={close}
        />
      );
    case "card":
      return (
        <CongratsCard
          open={!closing}
          highlights={highlights}
          opponentName={opponentName}
          walletConnected={walletConnected}
          opponentNoZaps={opponentNoZaps}
          gameLink={gameLink}
          onZap={onZap}
          onClose={close}
          onOpenWalletSettings={onOpenWalletSettings}
        />
      );
    default:
      return null;
  }
}

function BonusWordStep({
  words,
  points,
  player,
  onExited,
}: {
  words: string[];
  points: number;
  player: string;
  onExited: () => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <BonusWordCelebration
      open={open}
      words={words}
      points={points}
      player={player}
      onRequestClose={() => setOpen(false)}
      onExited={onExited}
    />
  );
}

function MoveBanner({
  open,
  highlights,
  opponentName,
  onZap,
  onClose,
}: {
  open: boolean;
  highlights: MoveHighlights;
  opponentName: string;
  onZap?: () => void;
  onClose: () => void;
}) {
  const { mounted, state } = usePresence(open, EXIT_MS);

  // The clock runs only while the page is in view, so a move made while
  // I was away is still there when I come back.
  useEffect(() => {
    let timer: number | undefined;
    const update = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(onClose, BANNER_MS);
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [onClose]);

  if (!mounted) return null;
  return (
    <div className={`move-banner t-toast ${presenceClass(state)}`} role="status">
      <div className="move-banner-text">
        <div className="move-banner-title">Nice move!</div>
        <div className="move-banner-name">{opponentName}</div>
        <div className="move-banner-score">
          {highlights.word} · {highlights.score} points
        </div>
      </div>
      {onZap && (
        <button type="button" className="move-banner-zap" onClick={onZap}>
          <img src="/assets/bolt.svg" alt="" />
          Zap them
        </button>
      )}
      <button type="button" className="move-banner-close" onClick={onClose} aria-label="Dismiss">
        &times;
      </button>
    </div>
  );
}

export default OpponentMoveCelebration;
