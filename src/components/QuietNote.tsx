import "./QuietNote.css";

/** One small line, shown in stealth mode in place of a full-screen celebration. */
export function QuietNote({
  player,
  text,
  points,
}: {
  player?: string;
  text: string;
  points?: number;
}) {
  return (
    <div className="quiet-note" role="status">
      <span className="quiet-note-text">{player ? `${player}: ${text}` : text}</span>
      {points ? <span className="quiet-note-points">+{points}</span> : null}
    </div>
  );
}

export default QuietNote;
