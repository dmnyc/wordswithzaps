import { useCallback, useEffect, useRef, useState } from "react";
import type { MoveHighlights } from "../utils/achievements";
import { ZAPATHON_CELEBRATION_MS, ZapathonCelebration } from "./Celebrations";
import ZapSquareCelebration, { ZAP_SQUARE_CELEBRATION_MS } from "./ZapSquareCelebration";
import BonusWordCelebration from "./BonusWordCelebration";
import CongratsCard from "./CongratsCard";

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

type Step = "zapathon" | "zap-square" | "bonus-word" | "card" | "done";

const EXIT_MS = 250;

/** The same order as my own moves: a Zapathon outranks the zap square burst. */
function stepsFor(h: MoveHighlights, animationOnly: boolean): Step[] {
  const steps: Step[] = [];
  if (h.zapathon) steps.push("zapathon");
  else if (h.zapSquarePoints > 0) steps.push("zap-square");
  if (h.bonusWords.length > 0) steps.push("bonus-word");
  if (!animationOnly) steps.push("card");
  return [...steps, "done"];
}

/**
 * An opponent's good move: the animation I'd get for it myself, with their
 * name, then a small card to zap them. Good moves without an animation go
 * straight to the card, opened from the "Nice move!" button.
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
  const [closing, setClosing] = useState(false);
  const step: Step = steps[index];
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

  // Let the card animate out before it's removed.
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => onDoneRef.current(), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [closing]);
  const close = useCallback(() => setClosing(true), []);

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

export default OpponentMoveCelebration;
