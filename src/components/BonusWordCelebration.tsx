import { prefersCalm } from "../utils/calm";
import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { LETTER_VALUES } from "../engine/constants";
import { bonusKind, OSTRICH_PATH, type BonusKind } from "../utils/moveCard";
import { presenceClass, usePresence } from "../hooks/usePresence";
import { CelebrationKicker } from "./CelebrationKicker";
import { QuietNote } from "./QuietNote";
import { useStealth } from "../settings/theme";
import { useSoundOnShow } from "../sounds/useSoundOnShow";
import "./BonusWordCelebration.css";

interface BonusWordCelebrationProps {
  open: boolean;
  words: string[];
  points?: number;
  /** Names the opponent when it was their move. */
  player?: string;
  /** Triggered after the hold timer completes or when the user taps/presses Escape. */
  onRequestClose: () => void;
  /** Triggered after the exit animation finishes and the overlay unmounts. */
  onExited?: () => void;
}

const HOLD_MS = 1950;
const REDUCED_HOLD_MS = 1350;
const EXIT_MS = 280;
const TAP_GUARD_MS = 220;

function FamilySymbol({ kind }: { kind: BonusKind }) {
  if (kind === "nostr") {
    return (
      <svg
        className="bonus-2-symbol nostr"
        viewBox="17.5 16 33 36"
        aria-hidden="true"
      >
        <path d={OSTRICH_PATH} fill="currentColor" />
      </svg>
    );
  }
  return (
    <span className="bonus-2-symbol bitcoin" aria-hidden="true">
      ₿
    </span>
  );
}

/**
 * 2.0 Bonus Word celebration: physical bonus-word metal tiles with a shared
 * top-left light source, single continuous sheen sweep, Bitcoin/Nostr family
 * styling, and clean presence-managed enter/exit transitions.
 */
export function BonusWordCelebration({
  open,
  words,
  points,
  player,
  onRequestClose,
  onExited,
}: BonusWordCelebrationProps) {
  const stealth = useStealth();
  const { mounted, state } = usePresence(open, EXIT_MS);
  const onRequestCloseRef = useRef(onRequestClose);
  onRequestCloseRef.current = onRequestClose;
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;
  const openedAtRef = useRef(0);
  const wasMountedRef = useRef(false);

  // Preserve displayed content while closing so it doesn't vanish mid-fade.
  const displayRef = useRef<{ words: string[]; points?: number }>({
    words,
    points,
  });
  if (open && words.length > 0) {
    displayRef.current = { words, points };
  }

  // Fire onExited once the exit transition completes and the overlay unmounts.
  useEffect(() => {
    if (wasMountedRef.current && !mounted) {
      onExitedRef.current?.();
    }
    wasMountedRef.current = mounted;
  }, [mounted]);

  // Auto-advance after the calm hold duration; allow keyboard skip cleanly.
  useEffect(() => {
    if (!open) return;
    openedAtRef.current = performance.now();
    const hold = prefersCalm() ? REDUCED_HOLD_MS : HOLD_MS;
    const timer = window.setTimeout(() => {
      onRequestCloseRef.current();
    }, hold);

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" ||
        event.key === "Enter" ||
        event.key === " "
      ) {
        if (performance.now() - openedAtRef.current < TAP_GUARD_MS) return;
        event.preventDefault();
        onRequestCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const entries = useMemo(() => {
    const seen = new Set<string>();
    const list: { word: string; kind: BonusKind }[] = [];
    for (const raw of displayRef.current.words) {
      const word = raw.trim().toUpperCase();
      if (!word || seen.has(word)) continue;
      seen.add(word);
      list.push({ word, kind: bonusKind(word) });
    }
    return list;
  }, [open, words]);

  const nostrOnly = entries.length > 0 && entries.every((e) => e.kind === "nostr");
  useSoundOnShow(open && entries.length > 0 ? (nostrOnly ? "bonusNostr" : "bonusBitcoin") : null);

  if (!mounted || entries.length === 0) return null;

  if (stealth) {
    const names = entries.map((e) => e.word).join(", ");
    return (
      <QuietNote player={player} text={`Bonus word ${names}`} points={displayRef.current.points} />
    );
  }

  const families = new Set(entries.map((e) => e.kind));
  const primaryKind: BonusKind =
    families.size === 1 ? entries[0].kind : "bitcoin";
  const mixedFamilies = families.size > 1;
  const displayPoints = displayRef.current.points;
  const motion = presenceClass(state);

  const handleDismiss = () => {
    if (!open) return;
    if (performance.now() - openedAtRef.current < TAP_GUARD_MS) return;
    onRequestCloseRef.current();
  };

  return (
    <div
      className={`bonus-2-overlay kind-${mixedFamilies ? "mixed" : primaryKind} ${motion}`}
      role="status"
      aria-live="polite"
      aria-label={`Bonus word ${entries.map((e) => e.word).join(", ")}, double word score`}
      onClick={handleDismiss}
    >
      <div className="bonus-2-glow" aria-hidden="true" />
      <div className="bonus-2-halo" aria-hidden="true" />

      <div className="bonus-2-stage">
        {player && <CelebrationKicker player={player} action="found a" />}
        {!mixedFamilies && (
          <div className={`bonus-2-chip kind-${primaryKind}`}>
            <FamilySymbol kind={primaryKind} />
            <span>
              {primaryKind === "nostr"
                ? "Nostr bonus word"
                : "Bitcoin bonus word"}
            </span>
          </div>
        )}

        <div className="bonus-2-words">
          {entries.map(({ word, kind }, wordIdx) => {
            const letters = word.split("");
            const wordStyle = {
              "--word-len": letters.length,
              "--word-idx": wordIdx,
            } as CSSProperties;
            return (
              <div key={word} className="bonus-2-word-group">
                {mixedFamilies && (
                  <div className={`bonus-2-chip kind-${kind}`}>
                    <FamilySymbol kind={kind} />
                    <span>
                      {kind === "nostr"
                        ? "Nostr bonus word"
                        : "Bitcoin bonus word"}
                    </span>
                  </div>
                )}
                <div
                  className={`bonus-2-word kind-${kind}`}
                  style={wordStyle}
                >
                  {letters.map((ch, tileIdx) => {
                    const value = LETTER_VALUES[ch] ?? 0;
                    const tilePos =
                      letters.length > 1
                        ? `${(tileIdx / (letters.length - 1)) * 100}%`
                        : "50%";
                    const tileStyle = {
                      "--tile-i": tileIdx,
                      "--tile-pos": tilePos,
                    } as CSSProperties;
                    return (
                      <span
                        key={`${word}-${tileIdx}`}
                        className="bonus-2-tile"
                        style={tileStyle}
                      >
                        <span className="bonus-2-tile-letter">{ch}</span>
                        {value > 0 && (
                          <span className="bonus-2-tile-value">{value}</span>
                        )}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="bonus-2-meta">
          <span className="bonus-2-multiplier">2× word score</span>
          {typeof displayPoints === "number" && displayPoints > 0 && (
            <>
              <span className="bonus-2-dot" aria-hidden="true">
                ·
              </span>
              <span className="bonus-2-points">+{displayPoints} pts</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default BonusWordCelebration;
