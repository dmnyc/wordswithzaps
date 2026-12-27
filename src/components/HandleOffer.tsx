import { useState, useSyncExternalStore } from "react";
import { TbX } from "react-icons/tb";
import { addHandleToProfile } from "../nostr/handle";
import {
  dismissHandleCard,
  dismissHandleMessage,
  endHandleOffer,
  getHandleOffer,
  subscribeHandleOffer,
} from "../stores/handleOfferStore";
import BreakableAddress from "./BreakableAddress";
import "./HandleOffer.css";

/** Offers a tester their Words With Zaps handle, in the lobby or in the bell. */
export default function HandleOffer({
  place,
  onToast,
}: {
  place: "lobby" | "bell";
  onToast?: (message: string, tone?: "success" | "error" | "info") => void;
}) {
  const offer = useSyncExternalStore(subscribeHandleOffer, getHandleOffer);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(false);

  if (added && place === "bell") {
    return (
      <div className="handle-offer bell" role="status">
        <p className="handle-offer-title">Added to your profile</p>
      </div>
    );
  }
  if (!offer || !(place === "lobby" ? offer.inLobby : offer.inBell)) return null;

  const add = async () => {
    setError(null);
    setStep("Reading your profile…");
    try {
      await addHandleToProfile(offer.pubkey, offer.handle, setStep);
      setAdded(true);
      endHandleOffer();
      onToast?.("Handle added to your profile", "success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't update your profile");
    } finally {
      setStep(null);
    }
  };

  return (
    <div className={`handle-offer ${place}`}>
      <button
        type="button"
        className="handle-offer-close"
        onClick={place === "lobby" ? dismissHandleCard : dismissHandleMessage}
        disabled={step !== null}
        aria-label="Dismiss"
        title={place === "lobby" ? "Not now. It stays in your notifications." : "Dismiss"}
      >
        <TbX aria-hidden="true" />
      </button>
      <p className="handle-offer-title">You have a handle!</p>
      <p className="handle-offer-name">
        <BreakableAddress address={offer.handle} />
      </p>
      <p className="handle-offer-text">Add it to your Nostr profile?</p>
      {offer.replaces && (
        <p className="handle-offer-note">
          Replaces <BreakableAddress address={offer.replaces} />
        </p>
      )}
      {error && (
        <p className="handle-offer-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="handle-offer-add" onClick={add} disabled={step !== null}>
        {step ?? "Add to Profile"}
      </button>
      <p className="handle-offer-note">Nothing else changes. We save a backup first.</p>
    </div>
  );
}
