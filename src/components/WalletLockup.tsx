import type { ReactNode } from "react";
import { TbCheck, TbCopy } from "react-icons/tb";
import "./WalletLockup.css";

interface WalletLockupProps {
  icon: ReactNode;
  name: string;
  /** Tells two wallets of one kind apart, such as "My Wallet". */
  detail?: string | null;
  address: string | null | undefined;
  /** In place of the address when there is none. */
  fallback: string;
  copied: boolean;
  onCopy: (address: string) => void;
  /** Tapping the icon or the name. */
  onOpen?: () => void;
  openTitle?: string;
}

/** Which wallet this is: its icon, with the name over the address. */
export default function WalletLockup({
  icon,
  name,
  detail,
  address,
  fallback,
  copied,
  onCopy,
  onOpen,
  openTitle,
}: WalletLockupProps) {
  const title = (
    <>
      <span className="wallet-lockup-type">{name}</span>
      {detail && detail !== fallback && (
        <span className="wallet-lockup-detail">&middot; {detail}</span>
      )}
    </>
  );

  return (
    <div className="wallet-lockup">
      <span className="wallet-lockup-icon">{icon}</span>
      <div className="wallet-lockup-text">
        {onOpen ? (
          <button type="button" className="wallet-lockup-name" onClick={onOpen} title={openTitle}>
            {title}
          </button>
        ) : (
          <span className="wallet-lockup-name">{title}</span>
        )}
        {address ? (
          <button
            type="button"
            className={`wallet-lockup-address${copied ? " copied" : ""}`}
            onClick={() => onCopy(address)}
            title={`Copy ${address}`}
            aria-label={`Copy lightning address ${address}`}
          >
            <span>{address}</span>
            {copied ? <TbCheck aria-hidden="true" /> : <TbCopy aria-hidden="true" />}
          </button>
        ) : (
          <span className="wallet-lockup-fallback">{fallback}</span>
        )}
      </div>
    </div>
  );
}
