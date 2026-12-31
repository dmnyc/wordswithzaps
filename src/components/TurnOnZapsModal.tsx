import { useEffect, useRef, useState } from "react";
import { useWallet } from "../hooks/useWallet";
import { WalletKind } from "../types/wallet";
import { turnOnZaps } from "../wallet/turnOnZaps";
import BreakableAddress from "./BreakableAddress";
import { Modal } from "./Modal";
import "./Invite.css";
import "./TurnOnZapsModal.css";

/** One button from no wallet to being zappable, for players who just signed up. */
export default function TurnOnZapsModal({
  pubkey,
  step,
  walletChecking,
  onClose,
}: {
  pubkey: string;
  /** "Step 3 of 3" at sign-up. */
  step?: string;
  /** Still looking for a saved wallet: making one meanwhile could leave two. */
  walletChecking: boolean;
  onClose: (address: string | null) => void;
}) {
  const { activeWallet, createSparkWallet } = useWallet();
  const [wanted, setWanted] = useState(false);
  const [doing, setDoing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const busy = wanted || doing !== null;
  const wallet = useRef({ activeWallet, createSparkWallet });
  wallet.current = { activeWallet, createSparkWallet };

  useEffect(() => {
    if (!wanted || walletChecking) return;
    setWanted(false);
    setDoing("Creating your wallet…");
    turnOnZaps(pubkey, {
      hasWallet: wallet.current.activeWallet?.kind === WalletKind.SPARK,
      createWallet: wallet.current.createSparkWallet,
      onStep: setDoing,
    })
      .then(setAddress)
      .catch((err) => {
        console.error("Couldn't turn on zaps:", err);
        setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      })
      .finally(() => setDoing(null));
  }, [wanted, walletChecking, pubkey]);

  return (
    <Modal
      open
      ariaLabel="Turn on zaps"
      onClose={() => {
        if (!busy) onClose(address);
      }}
    >
      <div className="invite-body zaps-on">
        {step && !address && <p className="login-step">{step}</p>}
        <img src="/assets/bolt-yellow.svg" alt="" className="zaps-on-bolt" />
        <h2 className="invite-title">{address ? "You can get zapped!" : "Get zapped for your moves"}</h2>
        {address ? (
          <p className="zaps-on-address">
            <BreakableAddress address={address} />
          </p>
        ) : (
          <p className="invite-text">Get a Lightning wallet and address, backed up with your key.</p>
        )}
        {error && (
          <p className="invite-error" role="alert">
            {error}
          </p>
        )}
        {address ? (
          <button type="button" className="create-btn" onClick={() => onClose(address)}>
            Continue
          </button>
        ) : (
          <>
            <button
              type="button"
              className="create-btn"
              disabled={busy}
              onClick={() => {
                setError(null);
                setWanted(true);
              }}
            >
              {busy ? (doing ?? "Getting ready…") : error ? "Try again" : "Turn on zaps"}
            </button>
            <button type="button" className="text-btn invite-copy" onClick={() => onClose(null)} disabled={busy}>
              Not now
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
