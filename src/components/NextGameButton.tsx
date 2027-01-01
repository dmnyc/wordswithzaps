import { TbArrowRight } from "react-icons/tb";
import { nameOf, shortNpub, useProfile } from "../hooks/useProfile";
import UserAvatar from "./UserAvatar";
import "./NextGameButton.css";

interface NextGameButtonProps {
  opponentPubkey: string;
  onOpen: () => void;
}

/** Under the controls while you wait: the next game where it's your turn. */
export default function NextGameButton({ opponentPubkey, onOpen }: NextGameButtonProps) {
  const profile = useProfile(opponentPubkey);
  return (
    <button type="button" className="next-game-btn" onClick={onOpen}>
      <span className="next-game-label">Next game</span>
      <UserAvatar src={profile?.picture} className="next-game-avatar" />
      <span className="next-game-name">{nameOf(profile) || shortNpub(opponentPubkey)}</span>
      <TbArrowRight className="next-game-arrow" aria-hidden="true" />
    </button>
  );
}
