import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { TbCheck, TbChevronDown, TbLock } from "react-icons/tb";
import type { PracticeDifficulty } from "../prizes/ledger";
import { getPrizeLedger, subscribePrizeLedger } from "../prizes/prizeStore";
import {
  getComputerName,
  getComputerPicture,
  getDefaultPracticeDifficulty,
  getDifficultyStatuses,
  loadPracticeSession,
  subscribePracticeSession,
  type PracticeSessionData,
} from "../practice/practiceStore";
import UserAvatar from "./UserAvatar";
import "./PracticeSection.css";

interface PracticeSectionProps {
  pubkey: string;
  onStartPractice: (difficulty: PracticeDifficulty) => void;
  onResumePractice: (session: PracticeSessionData) => void;
}

export function PracticeSection({
  pubkey,
  onStartPractice,
  onResumePractice,
}: PracticeSectionProps) {
  const ledger = useSyncExternalStore(subscribePrizeLedger, getPrizeLedger);
  const statuses = useMemo(() => getDifficultyStatuses(ledger), [ledger]);
  const defaultDifficulty = useMemo(
    () => getDefaultPracticeDifficulty(ledger),
    [ledger],
  );
  const [selected, setSelected] = useState<PracticeDifficulty>(defaultDifficulty);
  const [chooserOpen, setChooserOpen] = useState(false);
  const [savedSession, setSavedSession] = useState<PracticeSessionData | null>(
    () => loadPracticeSession(pubkey),
  );

  useEffect(() => {
    setSavedSession(loadPracticeSession(pubkey));
    return subscribePracticeSession(() => {
      setSavedSession(loadPracticeSession(pubkey));
    });
  }, [pubkey]);

  // Keep selection valid if unlocked difficulties change (e.g. ledger finishes loading).
  useEffect(() => {
    const current = statuses.find((s) => s.difficulty === selected);
    if (!current?.unlocked) {
      setSelected(defaultDifficulty);
    }
  }, [statuses, selected, defaultDifficulty]);

  const activeSaved =
    savedSession && savedSession.state.meta.status === "active"
      ? savedSession
      : null;

  const savedScores = useMemo(() => {
    if (!activeSaved) return null;
    const isP1 = activeSaved.state.meta.playerOne === pubkey;
    return {
      my: isP1
        ? activeSaved.state.scoring.p1Score
        : activeSaved.state.scoring.p2Score,
      computer: isP1
        ? activeSaved.state.scoring.p2Score
        : activeSaved.state.scoring.p1Score,
    };
  }, [activeSaved, pubkey]);

  const rowDifficulty = activeSaved?.difficulty ?? selected;
  const rowLabel = statuses.find((s) => s.difficulty === rowDifficulty)?.label;
  // One Practice game at a time: pick an opponent once this one is over.
  const showChooser = chooserOpen && !activeSaved;

  return (
    <section className="practice-section" aria-labelledby="computer-play-heading">
      <h2 id="computer-play-heading">Computer Play</h2>
      <div className="practice-card">
        <div className="practice-row">
          <UserAvatar
            src={getComputerPicture(rowDifficulty)}
            className="practice-avatar"
          />
          <div className="practice-row-info">
            <span className="practice-row-name">{getComputerName(rowDifficulty)}</span>
            <span className="practice-row-meta">
              {activeSaved && savedScores
                ? `${savedScores.my} – ${savedScores.computer}`
                : rowLabel}
            </span>
          </div>
          {!activeSaved && (
            <button
              type="button"
              className={`practice-choose-btn ${showChooser ? "open" : ""}`}
              onClick={() => setChooserOpen((open) => !open)}
              aria-expanded={showChooser}
              aria-label="Choose a computer player"
              title="Choose a computer player"
            >
              <TbChevronDown aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="practice-play-btn"
            onClick={() =>
              activeSaved ? onResumePractice(activeSaved) : onStartPractice(selected)
            }
          >
            {activeSaved ? "Resume" : "Play"}
          </button>
        </div>

        {showChooser && (
          <div
            className="practice-difficulties"
            role="radiogroup"
            aria-label="Practice difficulty"
          >
            {statuses.map((item) => {
              const isSelected = selected === item.difficulty;
              return (
                <button
                  key={item.difficulty}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={!item.unlocked}
                  title={item.unlockHint}
                  className={`practice-diff-btn ${isSelected ? "selected" : ""} ${
                    !item.unlocked ? "locked" : ""
                  }`}
                  onClick={() => {
                    setSelected(item.difficulty);
                    setChooserOpen(false);
                  }}
                >
                  <UserAvatar
                    src={getComputerPicture(item.difficulty)}
                    className="practice-avatar small"
                  />
                  <span className="practice-diff-text">
                    <span className="practice-diff-name">{getComputerName(item.difficulty)}</span>
                    <span className="practice-diff-status">{item.label}</span>
                  </span>
                  {!item.unlocked ? (
                    <TbLock className="practice-diff-icon" aria-label={item.unlockHint} />
                  ) : item.beaten ? (
                    <TbCheck className="practice-diff-icon beaten" aria-label="Beaten" />
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export default PracticeSection;
