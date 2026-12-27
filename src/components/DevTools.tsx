import { useState, useSyncExternalStore } from "react";
import { getDevToolsVisible, subscribeAppSettings } from "../settings/appSettings";
import { ANIMATION_TOOLS } from "../utils/animationTools";
import type { MoveHighlights } from "../utils/achievements";
import type { CreditedBonusWord } from "../utils/moveHistory";
import "./DevTools.css";

interface DevToolsProps {
  onTriggerVictory: () => void;
  onTriggerGameOver: (
    outcome:
      | "won"
      | "lost"
      | "tie"
      | "abandoned"
      | "forfeit-lost"
      | "forfeit-won",
  ) => void;
  onTriggerZapAnimation: () => void;
  onTriggerZapathon: () => void;
  onTriggerZapSquare: () => void;
  onTriggerBonusCelebration: () => void;
  onTriggerOpponentMove: (highlights: MoveHighlights) => void;
  onRepairRack?: () => Promise<string[]>;
  onRepairBonusWords?: () => Promise<CreditedBonusWord[]>;
  onPlaceBonusWord?: () => void;
  onClearBonusWord?: () => void;
}

export const SAMPLE_OPPONENT_MOVES: { label: string; highlights: MoveHighlights }[] = [
  {
    label: "High Score",
    highlights: {
      word: "QUARTZ",
      score: 68,
      zapathon: false,
      zapSquarePoints: 0,
      bonusWords: [],
      doubleWord: false,
    },
  },
  {
    label: "Double Word",
    highlights: {
      word: "SPHINX",
      score: 32,
      zapathon: false,
      zapSquarePoints: 0,
      bonusWords: [],
      doubleWord: true,
    },
  },
  {
    label: "Zap Square",
    highlights: {
      word: "ZIGZAG",
      score: 38,
      zapathon: false,
      zapSquarePoints: 21,
      bonusWords: [],
      doubleWord: false,
    },
  },
  {
    label: "Zapathon",
    highlights: {
      word: "JUKEBOX",
      score: 92,
      zapathon: true,
      zapSquarePoints: 0,
      bonusWords: [],
      doubleWord: false,
    },
  },
  {
    label: "Bonus Word",
    highlights: {
      word: "BITCOIN",
      score: 44,
      zapathon: false,
      zapSquarePoints: 0,
      bonusWords: ["BITCOIN"],
      doubleWord: false,
    },
  },
  {
    label: "Everything",
    highlights: {
      word: "NOSTRICHES",
      score: 148,
      zapathon: true,
      zapSquarePoints: 21,
      bonusWords: ["NOSTRICHES"],
      doubleWord: true,
    },
  },
];

export function DevTools({
  onTriggerVictory,
  onTriggerGameOver,
  onTriggerZapAnimation,
  onTriggerZapathon,
  onTriggerZapSquare,
  onTriggerBonusCelebration,
  onTriggerOpponentMove,
  onRepairRack,
  onRepairBonusWords,
  onPlaceBonusWord,
  onClearBonusWord,
}: DevToolsProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [repairStatus, setRepairStatus] = useState<string | null>(null);
  const [bonusRepairBusy, setBonusRepairBusy] = useState(false);
  const [bonusRepairStatus, setBonusRepairStatus] = useState<string | null>(
    null,
  );
  const visible = useSyncExternalStore(subscribeAppSettings, getDevToolsVisible);

  if (!ANIMATION_TOOLS || !visible) return null;

  return (
    <div className="dev-tools">
      <button
        className="dev-tools-toggle"
        onClick={() => setIsOpen((p) => !p)}
        type="button"
      >
        DEV
      </button>

      {isOpen && (
        <div className="dev-tools-panel">
          <div className="dev-tools-section">
            <div className="dev-tools-section-title">Animations</div>
            <button type="button" onClick={onTriggerVictory}>
              Victory confetti
            </button>
            <button type="button" onClick={onTriggerZapAnimation}>
              Zap lightning
            </button>
            <button type="button" onClick={onTriggerZapathon}>
              Zapathon
            </button>
            <button type="button" onClick={onTriggerZapSquare}>
              Zap square
            </button>
            <button type="button" onClick={onTriggerBonusCelebration}>
              Bonus word
            </button>
          </div>

          {/* Previews get the animations only: the rest can post or change real games. */}
          {import.meta.env.DEV && (
            <>
              <div className="dev-tools-section">
                <div className="dev-tools-section-title">Game Over Modals</div>
                <button type="button" onClick={() => onTriggerGameOver("won")}>
                  Won
                </button>
                <button type="button" onClick={() => onTriggerGameOver("lost")}>
                  Lost
                </button>
                <button type="button" onClick={() => onTriggerGameOver("tie")}>
                  Tie
                </button>
                <button
                  type="button"
                  onClick={() => onTriggerGameOver("abandoned")}
                >
                  Abandoned
                </button>
                <button
                  type="button"
                  onClick={() => onTriggerGameOver("forfeit-lost")}
                >
                  Forfeit (I lost)
                </button>
                <button
                  type="button"
                  onClick={() => onTriggerGameOver("forfeit-won")}
                >
                  Forfeit (I won)
                </button>
              </div>

              <div className="dev-tools-section">
                <div className="dev-tools-section-title">Opponent moves</div>
                {SAMPLE_OPPONENT_MOVES.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => onTriggerOpponentMove(sample.highlights)}
                  >
                    {sample.label}
                  </button>
                ))}
              </div>

              {(onPlaceBonusWord || onRepairBonusWords) && (
                <div className="dev-tools-section">
                  <div className="dev-tools-section-title">Bonus Words</div>
                  {onPlaceBonusWord && (
                    <button type="button" onClick={onPlaceBonusWord}>
                      Place BITCOIN
                    </button>
                  )}
                  {onClearBonusWord && (
                    <button type="button" onClick={onClearBonusWord}>
                      Clear bonus tiles
                    </button>
                  )}
                  {onRepairBonusWords && (
                    <button
                      type="button"
                      disabled={bonusRepairBusy}
                      onClick={async () => {
                        setBonusRepairBusy(true);
                        setBonusRepairStatus("Scanning history...");
                        try {
                          const credited = await onRepairBonusWords();
                          if (credited.length === 0) {
                            setBonusRepairStatus("No missed bonus words found");
                          } else {
                            const summary = credited
                              .map((c) => `${c.word} (+${c.pointsAdded})`)
                              .join(", ");
                            setBonusRepairStatus(`Credited: ${summary}`);
                          }
                        } catch (err) {
                          setBonusRepairStatus(
                            `Failed: ${err instanceof Error ? err.message : String(err)}`,
                          );
                        } finally {
                          setBonusRepairBusy(false);
                        }
                      }}
                    >
                      {bonusRepairBusy ? "Crediting..." : "Credit missed bonus words"}
                    </button>
                  )}
                  {bonusRepairStatus && (
                    <div className="dev-tools-status">{bonusRepairStatus}</div>
                  )}
                </div>
              )}

              {onRepairRack && (
                <div className="dev-tools-section">
                  <div className="dev-tools-section-title">Rack</div>
                  <button
                    type="button"
                    onClick={async () => {
                      setRepairStatus("Repairing...");
                      try {
                        const newRack = await onRepairRack();
                        setRepairStatus(`Repaired: ${newRack.join(", ")}`);
                      } catch (err) {
                        setRepairStatus(
                          `Failed: ${err instanceof Error ? err.message : String(err)}`,
                        );
                      }
                    }}
                  >
                    Repair rack
                  </button>
                  {repairStatus && (
                    <div className="dev-tools-status">{repairStatus}</div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default DevTools;
