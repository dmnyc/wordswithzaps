import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { TbCheck, TbChevronDown, TbLock } from "react-icons/tb";
import type { PracticeDifficulty } from "../prizes/ledger";
import {
  getPrizeLedger,
  isPrizeSyncBlocked,
  subscribePrizeLedger,
  syncPrizeLedger,
} from "../prizes/prizeStore";
import { computerTries, countComputerGames, countTries, triesLabel } from "../prizes/tries";
import {
  getComputerName,
  getComputerPicture,
  getDefaultPracticeDifficulty,
  getDifficultyStatuses,
  isComputerPlayCollapsed,
  isUntouchedSession,
  loadPracticeSession,
  setComputerPlayCollapsed,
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
  // The signer didn't open the player's saved wins, so some may be missing here.
  const syncBlocked = useSyncExternalStore(subscribePrizeLedger, isPrizeSyncBlocked);
  const [syncing, setSyncing] = useState(false);
  const statuses = useMemo(() => getDifficultyStatuses(ledger), [ledger]);
  const defaultDifficulty = useMemo(
    () => getDefaultPracticeDifficulty(ledger),
    [ledger],
  );
  // Until you pick someone, it's the next one to beat, also once the prize
  // tiles arrive a moment after the lobby does.
  const [picked, setPicked] = useState<PracticeDifficulty | null>(null);
  const selected =
    statuses.find((s) => s.difficulty === picked && s.unlocked)?.difficulty ??
    defaultDifficulty;
  const [chooserOpen, setChooserOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => isComputerPlayCollapsed(pubkey));
  const [savedSession, setSavedSession] = useState<PracticeSessionData | null>(
    () => loadPracticeSession(pubkey),
  );

  useEffect(() => {
    setSavedSession(loadPracticeSession(pubkey));
    setCollapsed(isComputerPlayCollapsed(pubkey));
    return subscribePracticeSession(() => {
      setSavedSession(loadPracticeSession(pubkey));
    });
  }, [pubkey]);

  const activeSaved =
    savedSession &&
    savedSession.state.meta.status === "active" &&
    !isUntouchedSession(savedSession)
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
  /** "Hard · 3 tries". */
  const withTries = (difficulty: PracticeDifficulty, label: string | undefined) =>
    [label, triesLabel(computerTries(ledger, difficulty))].filter(Boolean).join(" · ");
  const games = countComputerGames(ledger);
  // Not while some may be missing here; "Sync wins" takes its place.
  const gamesPlayed = games > 0 && !syncBlocked && !syncing && (
    <span className="practice-games">
      {" · "}
      {games.toLocaleString()} {games === 1 ? "game" : "games"}
    </span>
  );
  // Beside Play there's only room for "Medium · 12 tries"; the list says more.
  const rowTries = computerTries(ledger, rowDifficulty).tries;
  const rowLabel = [
    statuses.find((s) => s.difficulty === rowDifficulty)?.label,
    rowTries > 0 && countTries(rowTries),
  ]
    .filter(Boolean)
    .join(" · ");
  // One Practice game at a time: pick an opponent once this one is over.
  const showChooser = chooserOpen && !activeSaved;
  const opponent = (
    <>
      <UserAvatar src={getComputerPicture(rowDifficulty)} className="practice-avatar" />
      <span className="practice-row-info">
        <span className="practice-row-name">{getComputerName(rowDifficulty)}</span>
        <span className="practice-row-meta">
          {activeSaved && savedScores
            ? `${savedScores.my} – ${savedScores.computer}`
            : rowLabel}
        </span>
      </span>
    </>
  );

  const syncButton = (syncBlocked || syncing) && (
    <button
      type="button"
      className="practice-sync-btn"
      disabled={syncing}
      title="Load your wins from your other devices"
      onClick={() => {
        setSyncing(true);
        void syncPrizeLedger().finally(() => setSyncing(false));
      }}
    >
      {syncing ? "Syncing…" : "Sync wins"}
    </button>
  );

  // All three beaten: Wordtron shows up. Play any of them, or fold the section away.
  const wordtron = statuses.find((s) => s.difficulty === "max");
  if (!activeSaved && wordtron) {
    return (
      <section className="practice-section" aria-labelledby="computer-play-heading">
        <div className="practice-heading">
          <h2 id="computer-play-heading" className="practice-fold">
            <button
              type="button"
              className={`practice-collapse${collapsed ? "" : " open"}`}
              aria-expanded={!collapsed}
              onClick={() => {
                setCollapsed(!collapsed);
                setComputerPlayCollapsed(pubkey, !collapsed);
              }}
            >
              <span>Computer Play{gamesPlayed}</span>
              <TbChevronDown aria-hidden="true" />
            </button>
          </h2>
          {syncButton}
        </div>
        {!collapsed && (
          <div className="practice-card">
            <p className="practice-again">
              {wordtron.beaten ? "You beat them all. Play again?" : "You beat all three. Or so you thought."}
            </p>
            {[wordtron, ...statuses.filter((s) => s !== wordtron)].map(({ difficulty, label }) => (
              <div
                key={difficulty}
                className={`practice-row${difficulty === "max" ? " practice-boss" : ""}`}
              >
                <div className="practice-opponent">
                  <UserAvatar src={getComputerPicture(difficulty)} className="practice-avatar" />
                  <span className="practice-row-info">
                    <span className="practice-row-name">{getComputerName(difficulty)}</span>
                    <span className="practice-row-meta">{withTries(difficulty, label)}</span>
                  </span>
                </div>
                <button
                  type="button"
                  className="practice-play-btn"
                  aria-label={`Play ${getComputerName(difficulty)}`}
                  onClick={() => onStartPractice(difficulty)}
                >
                  Play
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="practice-section" aria-labelledby="computer-play-heading">
      <div className="practice-heading">
        <h2 id="computer-play-heading">Computer Play{gamesPlayed}</h2>
        {syncButton}
      </div>
      <div className="practice-card">
        <div className="practice-row">
          {activeSaved ? (
            <div className="practice-opponent">{opponent}</div>
          ) : (
            <button
              type="button"
              className={`practice-opponent practice-choose-btn ${showChooser ? "open" : ""}`}
              onClick={() => setChooserOpen((open) => !open)}
              aria-expanded={showChooser}
              title="Choose a computer player"
            >
              {opponent}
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
                    setPicked(item.difficulty);
                    setChooserOpen(false);
                  }}
                >
                  <UserAvatar
                    src={getComputerPicture(item.difficulty)}
                    className="practice-avatar small"
                  />
                  <span className="practice-diff-text">
                    <span className="practice-diff-name">{getComputerName(item.difficulty)}</span>
                    <span className="practice-diff-status">{withTries(item.difficulty, item.label)}</span>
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
