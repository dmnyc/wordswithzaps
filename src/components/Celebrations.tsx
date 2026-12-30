import { BINGO_BONUS } from "../engine/constants";
import BrandArt from "./BrandArt";
import { CelebrationKicker } from "./CelebrationKicker";
import { ConfettiCanvas } from "./ConfettiCanvas";
import { QuietNote } from "./QuietNote";
import { useStealth } from "../settings/theme";
import { prefersCalm } from "../utils/calm";
import { useSoundOnShow } from "../sounds/useSoundOnShow";
import "./Celebrations.css";

/** How long each one stays up; its overlay fades out in the same time. */
export const ZAPATHON_CELEBRATION_MS = 2500;
export const VICTORY_CELEBRATION_MS = 8000;
/** After a computer game. */
export const PRACTICE_VICTORY_MS = 3000;

/** `player` names the opponent when it was their move. */
export function ZapathonCelebration({ player }: { player?: string }) {
  const stealth = useStealth();
  useSoundOnShow("zapathon");
  if (stealth) return <QuietNote player={player} text="Zapathon" points={BINGO_BONUS} />;
  return (
    <div className="zapathon-celebration">
      <ConfettiCanvas show="zapathon" />
      <div className="zapathon-celebration-content">
        {player && <CelebrationKicker player={player} action="played a" />}
        <BrandArt
          name="zapathon"
          alt="Zapathon"
          className="zapathon-celebration-graphic"
        />
        <div className="zapathon-bonus">+{BINGO_BONUS} bonus points</div>
      </div>
    </div>
  );
}

/** `ms`: how long it stays up. */
export function VictoryCelebration({
  my,
  opponent,
  ms = VICTORY_CELEBRATION_MS,
}: {
  my: number;
  opponent: number;
  ms?: number;
}) {
  const stealth = useStealth();
  // The confetti shimmers as it falls.
  useSoundOnShow("victory", prefersCalm() ? 0 : ms / 1000);
  // The result dialog says it.
  if (stealth) return null;
  return (
    <div className="victory-celebration">
      <ConfettiCanvas show="victory" />
      <div className="victory-celebration-content">
        <div className="victory-celebration-text">VICTORY!</div>
        <div className="victory-celebration-score">
          {my} - {opponent}
        </div>
      </div>
    </div>
  );
}
