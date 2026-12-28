/**
 * Moves the key this browser holds into a signer extension: install one, copy
 * the key over, switch. The copy here goes only once the extension has proved
 * it can sign for this account.
 */
import { useEffect, useState } from "react";
import { nip19 } from "nostr-tools";
import { hexToBytes } from "@noble/hashes/utils";
import { TbExternalLink } from "react-icons/tb";
import { NoExtensionError } from "../nostr/extensionCheck";
import { heldKey } from "../nostr/heldKey";
import { reloadToMoveKey } from "../utils/moveKeyReload";
import { copySecret, SECRET_CLIPBOARD_MS } from "../utils/secretClipboard";
import Modal from "./Modal";
import "./AnonymousModals.css";
import "./MoveKeyModal.css";

const SIGNERS = [
  { name: "Sidecar", about: "Signer, wallet and posting", url: "https://sidecar.top" },
  { name: "Coaster", about: "A simpler signer", url: "https://sidecar.top/coaster" },
];

export function MoveKeyModal({
  pubkey,
  onMove,
  onMoved,
  onBackUp,
  onClose,
}: {
  pubkey: string;
  onMove: () => Promise<void>;
  onMoved: () => void;
  onBackUp: () => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsReload, setNeedsReload] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), SECRET_CLIPBOARD_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    setError(null);
    try {
      const key = heldKey(pubkey);
      if (!key) throw new Error("no key");
      await copySecret(nip19.nsecEncode(hexToBytes(key)));
      setCopied(true);
    } catch {
      setError("Couldn't copy your key. Try Back up your key instead.");
    }
  };

  const move = async () => {
    setError(null);
    setNeedsReload(false);
    setMoving(true);
    try {
      await onMove();
      onMoved();
    } catch (err) {
      setNeedsReload(err instanceof NoExtensionError);
      setError(err instanceof Error ? err.message : "That didn't work. Try again.");
      setMoving(false);
    }
  };

  return (
    <Modal
      open
      title="Move key to a signer"
      className="keep-account-modal"
      onClose={() => {
        if (!moving) onClose();
      }}
      footer={
        <div className="wwz-modal-actions">
          <button
            className="wwz-modal-btn primary"
            type="button"
            disabled={moving}
            onClick={needsReload ? reloadToMoveKey : move}
          >
            {moving ? "Approve in your signer..." : needsReload ? "Reload page" : "Switch to my signer"}
          </button>
        </div>
      }
    >
      <p className="anon-modal-text">Use your account across Nostr, with your key kept safe.</p>
      <ol className="move-key-steps">
        <li>
          <h3>Add one to your browser</h3>
          {SIGNERS.map((s) => (
            <a
              key={s.name}
              className="move-key-signer"
              href={s.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>
                <strong>{s.name}</strong>
                <small>{s.about}</small>
              </span>
              <TbExternalLink aria-hidden />
            </a>
          ))}
        </li>
        <li>
          <h3>Import your key there</h3>
          <button type="button" className="move-key-copy" onClick={copy}>
            {copied ? "✓ Copied for 60 seconds" : "Copy secret key"}
          </button>
          <button type="button" className="move-key-link" onClick={onBackUp} disabled={moving}>
            No backup yet? Save one first
          </button>
        </li>
        <li>
          <h3>Switch</h3>
          <p>This browser then forgets your key.</p>
        </li>
      </ol>
      {error && (
        <p className="anon-modal-text error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}

export default MoveKeyModal;
