import { useEffect, useRef, useState } from "react";
import { nip19 } from "nostr-tools";
import { TbPhoto, TbX } from "react-icons/tb";
import { prepareImage } from "../composer/imagePrep";
import { BUG_TEXT_MAX, bugReportDetails, sendBugReport } from "../utils/bugReport";
import { Modal } from "./Modal";
import "./BugReportModal.css";

interface BugReportModalProps {
  open: boolean;
  /** Who is signed in; undefined when nobody is, or for an anonymous player. */
  pubkey: string | undefined;
  onClose: () => void;
  onSent: () => void;
}

/** Report an issue by email. Anonymous unless the player adds their npub. */
export default function BugReportModal({ open, pubkey, onClose, onSent }: BugReportModalProps) {
  // Kept while closed, so a half-written report isn't lost.
  const [text, setText] = useState("");
  const [picture, setPicture] = useState<{ blob: Blob; url: string } | null>(null);
  const [withNpub, setWithNpub] = useState(false);
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState<"picture" | "sending" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) setDetails(bugReportDetails());
  }, [open]);

  // Another account hasn't agreed to be named.
  useEffect(() => setWithNpub(false), [pubkey]);

  const url = picture?.url;
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBusy("picture");
    try {
      const { blob } = await prepareImage(file);
      if (blob.type === "image/gif") throw new Error("Choose a JPEG, PNG or WebP image.");
      setPicture({ blob, url: URL.createObjectURL(blob) });
    } catch (err) {
      setError(err instanceof Error ? err.message : "That image couldn't be read.");
    } finally {
      setBusy(null);
    }
  };

  const send = async () => {
    setError(null);
    setBusy("sending");
    try {
      await sendBugReport({
        text,
        details,
        website,
        picture: picture?.blob,
        npub: withNpub && pubkey ? nip19.npubEncode(pubkey) : undefined,
      });
      setText("");
      setPicture(null);
      setWithNpub(false);
      onSent();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send it. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open={open}
      title="Report an issue"
      onClose={onClose}
      footer={
        <button
          type="button"
          className="create-btn bug-send"
          disabled={!text.trim() || busy !== null}
          onClick={() => void send()}
        >
          {busy === "sending" ? "Sending…" : "Send"}
        </button>
      }
    >
      <div className="bug-report">
        <textarea
          className="bug-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={BUG_TEXT_MAX}
          rows={5}
          placeholder="What went wrong?"
          aria-label="What went wrong?"
          dir="auto"
        />
        {/* Off screen: only bots fill this in. */}
        <input
          className="bug-website"
          type="text"
          name="website"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
        />

        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ""; // the same file can be picked again
            void choose(file);
          }}
        />
        {picture ? (
          <div className="bug-picture">
            <img src={picture.url} alt="Your screenshot" />
            <button type="button" onClick={() => setPicture(null)} aria-label="Remove screenshot">
              <TbX aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="bug-row bug-add"
            onClick={() => fileRef.current?.click()}
            disabled={busy !== null}
          >
            <TbPhoto aria-hidden="true" />
            {busy === "picture" ? "Adding…" : "Add a screenshot"}
          </button>
        )}

        {pubkey && (
          <label className="bug-row bug-npub">
            <span>
              Include my npub
              <small>{withNpub ? "We can write back on Nostr." : "You're anonymous."}</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={withNpub}
              onChange={(e) => setWithNpub(e.target.checked)}
            />
          </label>
        )}

        <details className="bug-details">
          <summary>Also sent: version, screen size, browser</summary>
          <pre>{details}</pre>
        </details>

        {error && (
          <p className="bug-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
