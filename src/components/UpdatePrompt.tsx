import { useSyncExternalStore } from "react";
import { TbX } from "react-icons/tb";
import { dismissUpdate, isUpdateReady, subscribeUpdate } from "../stores/updateStore";
import "./UpdatePrompt.css";

/** A row in the lobby when a newer version is live. Never shown in a game. */
export default function UpdatePrompt() {
  const ready = useSyncExternalStore(subscribeUpdate, isUpdateReady);
  if (!ready) return null;
  return (
    <div className="update-prompt" role="status">
      <span className="update-prompt-text">New version</span>
      <button
        type="button"
        className="update-prompt-btn"
        onClick={() => window.location.reload()}
      >
        Update
      </button>
      <button
        type="button"
        className="update-prompt-close"
        onClick={dismissUpdate}
        aria-label="Not now"
        title="Not now"
      >
        <TbX aria-hidden="true" />
      </button>
    </div>
  );
}
