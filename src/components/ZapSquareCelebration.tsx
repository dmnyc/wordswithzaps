import { useMemo } from "react";
import { CelebrationKicker } from "./CelebrationKicker";
import { QuietNote } from "./QuietNote";
import { useStealth } from "../settings/theme";
import { useSoundOnShow } from "../sounds/useSoundOnShow";
import "./ZapSquareCelebration.css";

/** Total run time of the celebration; the caller unmounts it after this. */
export const ZAP_SQUARE_CELEBRATION_MS = 1800;

const SPARKS = 12;

/**
 * A brief "You landed on a ZAP SQUARE!" burst when someone covers a zap
 * square (`player` names the opponent when it was their move): the bolt strikes in, a gold ring and sparks flash out, and the
 * bonus points pop underneath. Non-interactive; plays once and fades.
 */
export function ZapSquareCelebration({ points, player }: { points: number; player?: string }) {
  const stealth = useStealth();
  useSoundOnShow("zapSquare");
  // Spread the sparks evenly with a little jitter so it doesn't look stamped.
  const sparks = useMemo(
    () =>
      Array.from({ length: SPARKS }, (_, i) => ({
        angle: (360 / SPARKS) * i + (Math.random() * 14 - 7),
        distance: 90 + Math.random() * 50,
        delay: Math.random() * 80,
      })),
    [],
  );

  if (stealth) return <QuietNote player={player} text="Zap square" points={points} />;

  return (
    <div className="zap-square-celebration" role="status" aria-live="polite">
      <div className="zap-square-flash" aria-hidden="true" />
      <div className="zap-square-content">
        <div className="zap-square-burst" aria-hidden="true">
          <span className="zap-square-ring" />
          {sparks.map((s, i) => (
            <span
              key={i}
              className="zap-square-spark"
              style={
                {
                  "--spark-angle": `${s.angle}deg`,
                  "--spark-distance": `${s.distance}px`,
                  animationDelay: `${180 + s.delay}ms`,
                } as React.CSSProperties
              }
            />
          ))}
          <span className="zap-square-tile">
            <img src="/assets/bolt-yellow.svg" alt="" className="zap-square-bolt" />
          </span>
        </div>
        <div className="zap-square-text">
          {player ? (
            <CelebrationKicker player={player} action="landed on a" />
          ) : (
            <span className="zap-square-kicker">You landed on a</span>
          )}
          <span className="zap-square-title">ZAP SQUARE!</span>
        </div>
        <div className="zap-square-points">+{points} points</div>
      </div>
    </div>
  );
}

export default ZapSquareCelebration;
