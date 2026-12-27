import "./CelebrationKicker.css";

/** "Nami landed on a": the small line over an opponent's celebration. */
export function CelebrationKicker({ player, action }: { player: string; action: string }) {
  return (
    <div className="celebration-kicker">
      <span className="celebration-kicker-name">{player}</span>
      <span>{action}</span>
    </div>
  );
}

export default CelebrationKicker;
