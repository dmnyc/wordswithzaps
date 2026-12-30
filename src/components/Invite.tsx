/** Invite links: making one, and answering one. */
import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { TbSend } from "react-icons/tb";
import BrandArt, { useBrandArtSrc } from "./BrandArt";
import Modal from "./Modal";
import UserAvatar from "./UserAvatar";
import { loadListedKeys } from "../hooks/useListedKey";
import { handleIn } from "../nostr/handle";
import { buildInviteLink, shortLinkLabel } from "../utils/shareUrl";
import "./Invite.css";

export interface Inviter {
  pubkey: string;
  name: string;
  picture?: string;
}

/** Who sent the link: on the sign-in screen and when starting the game. */
export function InviteFrom({ inviter }: { inviter: Inviter }) {
  return (
    <div className="invite-from">
      <UserAvatar src={inviter.picture} alt="" className="invite-from-avatar" />
      <span className="invite-from-name">{inviter.name}</span>
      <span className="invite-from-text">invited you to play</span>
    </div>
  );
}

export function InviteFriendModal({
  open,
  pubkey,
  onClose,
}: {
  open: boolean;
  pubkey: string;
  onClose: () => void;
}) {
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const zTile = useBrandArtSrc("z-tile");

  useEffect(() => {
    if (!open) return;
    let live = true;
    setCopied(false);
    // A handle makes a shorter link. Without the list, the npub works too.
    loadListedKeys()
      .then((file) => handleIn(file, pubkey))
      .catch(() => null)
      .then((handle) => {
        if (live) setLink(buildInviteLink(pubkey, handle));
      });
    return () => {
      live = false;
    };
  }, [open, pubkey]);

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* The link stays on screen to copy by hand. */
    }
  };
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const share = () => {
    if (!link) return;
    navigator.share({ text: "Play Words With Zaps with me!", url: link }).catch(() => {
      /* Closed without sending. */
    });
  };

  return (
    <Modal
      open={open}
      ariaLabel="Invite a friend"
      brand={
        <div className="invite-brand">
          <BrandArt name="wwz_logo_abbr_horiz" alt="" />
          Words With Zaps
        </div>
      }
      onClose={onClose}
    >
      <div className="invite-body">
        <h2 className="invite-title">Invite a friend</h2>
        <p className="invite-text">
          No Nostr account needed. Your friend opens this link and plays the first word.
        </p>
        {link && (
          <>
            <div className="invite-qr">
              <QRCodeSVG
                value={link}
                size={176}
                // The tile covers some of the code, so it carries more spare data.
                level="Q"
                bgColor="#ffffff"
                fgColor="#000000"
                imageSettings={{ src: zTile, height: 36, width: 36, excavate: true }}
              />
            </div>
            <a className="invite-link" href={link} onClick={(e) => e.preventDefault()}>
              {shortLinkLabel(link, 34)}
            </a>
          </>
        )}
        {canShare && (
          <button type="button" className="create-btn invite-send" onClick={share} disabled={!link}>
            <TbSend aria-hidden="true" />
            Send link
          </button>
        )}
        <button
          type="button"
          className={canShare ? "text-btn invite-copy" : "create-btn"}
          onClick={() => void copy()}
          disabled={!link}
        >
          {copied ? "Copied!" : "Copy link"}
        </button>
      </div>
    </Modal>
  );
}

export function AcceptInviteModal({
  inviter,
  hasGame,
  starting,
  error,
  onAccept,
  onClose,
}: {
  inviter: Inviter;
  /** They already have a game going: open it instead of starting another. */
  hasGame: boolean;
  starting: boolean;
  error: string | null;
  onAccept: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open
      ariaLabel="Game invitation"
      onClose={() => {
        if (!starting) onClose();
      }}
    >
      <div className="invite-body">
        <InviteFrom inviter={inviter} />
        {error && (
          <p className="invite-error" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="create-btn" onClick={onAccept} disabled={starting}>
          {starting ? "Starting your game…" : hasGame ? "Open your game" : "Start game"}
        </button>
      </div>
    </Modal>
  );
}
