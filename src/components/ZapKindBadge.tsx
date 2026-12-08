import type { ZapKind } from "../utils/zapKind";
import "./ZapKindBadge.css";

/** "Game zap" (certain, gold tile) or "From an opponent" (softer); nothing for other zaps. */
export default function ZapKindBadge({ kind }: { kind: ZapKind }) {
  if (kind === "other") return null;
  if (kind === "game") {
    return (
      <span className="zap-kind-badge game" title="Sent from one of your games">
        <span className="zap-kind-tile" aria-hidden="true">
          Z
        </span>
        Game zap
      </span>
    );
  }
  return (
    <span className="zap-kind-badge opponent" title="From someone you've played">
      From an opponent
    </span>
  );
}
