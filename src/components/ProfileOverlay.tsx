import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { fetchProfile } from "../nostr/profiles";
import type { NostrProfile } from "../types/nostr";
import { useWallet } from "../hooks/useWallet";
import PlayerProfileModal from "./PlayerProfileModal";

interface ProfileOverlayProps {
  pubkey: string;
  profile: NostrProfile | null;
  /** The game the card was opened from: zaps are tagged with it. */
  gameId?: string;
  gameAddress?: string;
  onClose: () => void;
}

/**
 * Someone's profile card (follow, mute, zap) opened from the bell or a game
 * thread. Rendered at the document root, since the nav and other dialogs
 * trap fixed children, and marked as an overlay so the bell stays open
 * behind it.
 */
export default function ProfileOverlay({
  pubkey,
  profile,
  gameId,
  gameAddress,
  onClose,
}: ProfileOverlayProps) {
  const { zapUser, state: walletState, bitcoinConnectConnected } = useWallet();
  // Someone only @mentioned may not have a loaded profile yet.
  const [loaded, setLoaded] = useState<NostrProfile | null>(null);
  useEffect(() => {
    if (profile) return;
    let live = true;
    fetchProfile(pubkey)
      .then((p) => live && setLoaded(p))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pubkey, profile]);
  return createPortal(
    <div data-wwz-overlay>
      <PlayerProfileModal
        open
        pubkey={pubkey}
        profile={profile ?? loaded}
        walletConnected={walletState.connected || bitcoinConnectConnected}
        onZap={(recipient, amount, message) =>
          zapUser({
            recipientPubkey: recipient,
            amountSats: amount,
            gameId: gameId ?? "",
            gameAddress,
            moveDescription: message,
          })
        }
        onClose={onClose}
      />
    </div>,
    document.body,
  );
}
