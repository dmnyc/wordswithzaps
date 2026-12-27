import { useEffect, useId, useMemo, useState } from "react";
import { findFavicon, parseNip05, verifyNip05 } from "../nostr/nip05";
import { useNewLook } from "../settings/newLook";
import "./Nip05.css";

/** Tabler's "rosette-discount-check" (MIT). */
const BADGE_PATH =
  "M12.01 2.011a3.2 3.2 0 0 1 2.113 .797l.154 .145l.698 .698a1.2 1.2 0 0 0 .71 .341l.135 .008h1a3.2 3.2 0 0 1 3.195 3.018l.005 .182v1c0 .27 .092 .533 .258 .743l.09 .1l.697 .698a3.2 3.2 0 0 1 .147 4.382l-.145 .154l-.698 .698a1.2 1.2 0 0 0 -.341 .71l-.008 .135v1a3.2 3.2 0 0 1 -3.018 3.195l-.182 .005h-1a1.2 1.2 0 0 0 -.743 .258l-.1 .09l-.698 .697a3.2 3.2 0 0 1 -4.382 .147l-.154 -.145l-.698 -.698a1.2 1.2 0 0 0 -.71 -.341l-.135 -.008h-1a3.2 3.2 0 0 1 -3.195 -3.018l-.005 -.182v-1a1.2 1.2 0 0 0 -.258 -.743l-.09 -.1l-.697 -.698a3.2 3.2 0 0 1 -.147 -4.382l.145 -.154l.698 -.698a1.2 1.2 0 0 0 .341 -.71l.008 -.135v-1l.005 -.182a3.2 3.2 0 0 1 3.013 -3.013l.182 -.005h1a1.2 1.2 0 0 0 .743 -.258l.1 -.09l.698 -.697a3.2 3.2 0 0 1 2.269 -.944zm3.697 7.282a1 1 0 0 0 -1.414 0l-3.293 3.292l-1.293 -1.292l-.094 -.083a1 1 0 0 0 -1.32 1.497l2 2l.094 .083a1 1 0 0 0 1.32 -.083l4 -4l.083 -.094a1 1 0 0 0 -.083 -1.32z";

/** Yellow, or the logo's shiny gold in the 2.0 look. */
export function VerifiedBadge() {
  const gold = useNewLook();
  const id = useId();
  return (
    <svg className="nip05-badge" viewBox="1 1 22 22" role="img" aria-label="Verified">
      <title>Verified</title>
      {gold && (
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#d99a00" />
          <stop offset="0.25" stopColor="#ffd21f" />
          <stop offset="0.45" stopColor="#fff6cf" />
          <stop offset="0.6" stopColor="#ffd21f" />
          <stop offset="1" stopColor="#c98a00" />
        </linearGradient>
      )}
      <path d={BADGE_PATH} fill={gold ? `url(#${id})` : "#ffcc00"} />
    </svg>
  );
}

/**
 * A player's NIP-05 address. The site's icon and the badge appear only once
 * the site confirms the address belongs to this key: a copied address with a
 * familiar logo would help impersonators.
 */
export function Nip05({
  address,
  pubkey,
  className = "",
}: {
  address: string;
  pubkey: string;
  className?: string;
}) {
  const parsed = useMemo(() => parseNip05(address), [address]);
  const [verified, setVerified] = useState(false);
  const [icon, setIcon] = useState<string | null>(null);

  useEffect(() => {
    setVerified(false);
    setIcon(null);
    if (!parsed) return;
    let canceled = false;
    void verifyNip05(parsed, pubkey).then(async (ok) => {
      if (canceled || !ok) return;
      setVerified(true);
      const src = await findFavicon(parsed.domain);
      if (!canceled) setIcon(src);
    });
    return () => {
      canceled = true;
    };
  }, [parsed, pubkey]);

  return (
    <div className={`nip05 ${className}`}>
      {verified && icon && (
        <img className="nip05-icon" src={icon} alt="" referrerPolicy="no-referrer" />
      )}
      <span className="nip05-label">{parsed?.label ?? address}</span>
      {verified && <VerifiedBadge />}
    </div>
  );
}

export default Nip05;
