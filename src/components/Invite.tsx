/** Invite links: making one, and answering one. */
import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { TbSend } from "react-icons/tb";
import BrandArt, { useBrandArtSrc } from "./BrandArt";
import Modal from "./Modal";
import Nip05 from "./Nip05";
import UserAvatar from "./UserAvatar";
import { loadListedKeys } from "../hooks/useListedKey";
import { nameOf, useProfile } from "../hooks/useProfile";
import { handleIn } from "../nostr/handle";
import { shortNpub } from "../utils/shortNpub";
import { buildInviteLink, shortLinkLabel } from "../utils/shareUrl";
import type { NostrProfile } from "../types/nostr";
import "./Invite.css";

export interface Inviter {
  pubkey: string;
  name: string;
  picture?: string;
}

/** Who sent the link: on the sign-in screen, when starting the game and after. */
export function InviteFrom({
  inviter,
  text = "invited you to play",
}: {
  inviter: Inviter;
  text?: string;
}) {
  return (
    <div className="invite-from">
      <UserAvatar src={inviter.picture} alt="" className="invite-from-avatar" />
      <span className="invite-from-name">{inviter.name}</span>
      <span className="invite-from-text">{text}</span>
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

/** A game about to start with someone who hasn't asked for one. */
export interface NewGame {
  opponent: NostrProfile;
  /** Set for a rematch: the game that just ended. */
  finishedGameId?: string;
}

/** The last look before a new game reaches the other player. */
export function NewGameModal({
  game: { opponent, finishedGameId },
  starting,
  error,
  onStart,
  onClose,
}: {
  game: NewGame;
  starting: boolean;
  error: string | null;
  onStart: () => void;
  onClose: () => void;
}) {
  const profile = useProfile(opponent.pubkey) ?? opponent;
  const name = nameOf(profile);
  const key = shortNpub(opponent.pubkey);
  const close = () => {
    if (!starting) onClose();
  };
  return (
    <Modal open title={finishedGameId ? "Rematch" : "New game"} onClose={close}>
      <div className="invite-body">
        <UserAvatar src={profile.picture} alt="" className="invite-from-avatar" />
        <span className="invite-from-name">{name || key}</span>
        {/* Tells apart people with the same name. */}
        {profile.nip05 ? (
          <Nip05 address={profile.nip05} pubkey={opponent.pubkey} className="new-game-id" />
        ) : (
          name && <span className="new-game-id">{key}</span>
        )}
        <p className="new-game-text">
          <span>This invites them to play.</span> <span>You go first.</span>
        </p>
        {error && (
          <p className="invite-error" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="create-btn" onClick={onStart} disabled={starting}>
          {starting ? "Starting…" : error ? "Try again" : "Start game"}
        </button>
        <button type="button" className="text-btn invite-copy" onClick={close} disabled={starting}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}

/** Once their game is open: follow the person who sent the link. */
export function FollowInviterModal({
  inviter,
  madeHere,
  onClose,
}: {
  inviter: Inviter;
  /** The account was just made here. */
  madeHere: boolean;
  onClose: (followed: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The link may have opened its game before their profile arrived.
  const profile = useProfile(inviter.pubkey);
  const shown = {
    ...inviter,
    name: nameOf(profile) || inviter.name,
    picture: profile?.picture ?? inviter.picture,
  };
  const follow = async () => {
    setBusy(true);
    setError(null);
    try {
      const { setFollowing } = await import("../nostr/listEdits");
      await setFollowing(inviter.pubkey, true, { madeHere });
      onClose(true);
    } catch (err) {
      console.error("Couldn't follow:", err);
      setError(err instanceof Error ? err.message : "Couldn't update your follow list.");
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      ariaLabel={`Follow ${shown.name}`}
      onClose={() => {
        if (!busy) onClose(false);
      }}
    >
      <div className="invite-body">
        <InviteFrom inviter={shown} text="Follow them on Nostr?" />
        {error && (
          <p className="invite-error" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="create-btn" onClick={() => void follow()} disabled={busy}>
          {busy ? "Following…" : error ? "Try again" : "Follow"}
        </button>
        <button
          type="button"
          className="text-btn invite-copy"
          onClick={() => onClose(false)}
          disabled={busy}
        >
          Not now
        </button>
      </div>
    </Modal>
  );
}
