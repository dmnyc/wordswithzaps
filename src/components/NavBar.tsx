import { useEffect, useRef, useState } from "react";
import type { NDKUser } from "@nostr-dev-kit/ndk";
import type { WalletProviderType } from "../types/wallet";

import {
  SparkLogo,
  NwcLogo,
  BitcoinConnectLogo,
  EyeIcon,
} from "./icons/WalletIcons";
import { WifiIcon } from "./icons/RelayIcons";
import { updateSetting } from "../settings/nostrSettings";
import {
  getZapAnimationEnabled,
  setZapAnimationEnabled,
  getDefaultNostrClient,
  setDefaultNostrClient,
} from "../settings/appSettings";
import NotificationBell from "./NotificationBell";
import { NOSTR_CLIENTS } from "../utils/nostrClients";
import UserAvatar from "./UserAvatar";
import { presenceClass, usePresence } from "../hooks/usePresence";
import "./NavBar.css";
import PopNumber from "./motion/PopNumber";

const BALANCE_HIDDEN_KEY = "wordswithzaps_balance_hidden";

interface NavBarProps {
  user: NDKUser | null;
  onDisconnect: () => void;
  onBackToLobby?: () => void;
  onOpenSupportZap?: () => void;
  walletConnected?: boolean;
  walletBalance?: number;
  walletUsdbBalance?: string | null;
  walletStableBalanceActive?: boolean;
  walletLoading?: boolean;
  walletType?: WalletProviderType;
  onOpenWalletSettings?: () => void;
  onOpenProfileSettings?: () => void;
  onOpenAbout?: () => void;
  onShareGame?: () => void;
  connectionMethod?: "nip07" | "private-key" | "nip46" | null;
  relayCount?: number;
  /** Temporary connections (opponents' inboxes, indexers). */
  temporaryRelayCount?: number;
  onOpenRelayList?: () => void;
  /**
   * On desktop, let the bar collapse into a corner widget so more of the
   * game board is visible (used on the game screen).
   */
  collapsible?: boolean;
  onOpenGame?: (gameId: string, opponentPubkey: string) => void;
}

const NAV_COLLAPSED_KEY = "wwz_game_nav_collapsed";

function readNavCollapsed(): boolean {
  try {
    // Collapsed by default: the point is to give the board more room.
    return localStorage.getItem(NAV_COLLAPSED_KEY) !== "false";
  } catch {
    return true;
  }
}

function WalletTypeIcon({ walletType }: { walletType?: WalletProviderType }) {
  if (walletType === "spark") {
    return <SparkLogo className="wallet-type-icon spark" />;
  }
  if (walletType === "nwc") {
    return <NwcLogo className="wallet-type-icon nwc" />;
  }
  if (walletType === "bitcoin-connect") {
    return <BitcoinConnectLogo className="wallet-type-icon bitcoin-connect" />;
  }
  return null;
}

export function NavBar({
  user,
  onDisconnect,
  onBackToLobby,
  onOpenSupportZap,
  walletConnected,
  walletBalance,
  walletUsdbBalance,
  walletStableBalanceActive,
  walletLoading,
  walletType,
  onOpenWalletSettings,
  onOpenProfileSettings,
  onOpenAbout,
  onShareGame,
  connectionMethod,
  relayCount,
  temporaryRelayCount,
  onOpenRelayList,
  collapsible = false,
  onOpenGame,
}: NavBarProps) {
  const [collapsedPref, setCollapsedPref] = useState(readNavCollapsed);
  const collapsed = collapsible && collapsedPref;
  const toggleCollapsed = () => {
    setCollapsedPref((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(NAV_COLLAPSED_KEY, String(next));
      } catch {
        // ignore storage failures (private mode etc.)
      }
      return next;
    });
  };
  const temporaryRelays = temporaryRelayCount ?? 0;
  const relayCountTitle =
    temporaryRelays > 0
      ? `${relayCount ?? 0} of your relays, plus ${temporaryRelays} temporary connection${temporaryRelays === 1 ? "" : "s"} (opponents' relays, lookups)`
      : `${relayCount ?? 0} of your relays`;
  const relayCountLabel = (
    <>
      {relayCount ?? 0}
      {temporaryRelays > 0 && (
        <span className="relay-count-temporary"> +{temporaryRelays}</span>
      )}
    </>
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [zapAnimationOn, setZapAnimationOn] = useState(getZapAnimationEnabled);
  const [nostrClient, setNostrClient] = useState(getDefaultNostrClient);

  // Settings can change from another device (synced via relays); re-read
  // whenever the menu opens.
  useEffect(() => {
    if (!menuOpen) return;
    setZapAnimationOn(getZapAnimationEnabled());
    setNostrClient(getDefaultNostrClient());
  }, [menuOpen]);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [hideBalance, setHideBalance] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return localStorage.getItem(BALANCE_HIDDEN_KEY) === "true";
    } catch {
      return false;
    }
  });

  // Keep each menu mounted briefly after closing so it can animate out.
  const userMenu = usePresence(menuOpen, 150);
  const walletMenu = usePresence(walletMenuOpen, 150);

  const [profileSnapshot, setProfileSnapshot] = useState<Record<
    string,
    unknown
  > | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
        setWalletMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(BALANCE_HIDDEN_KEY, String(hideBalance));
      // Sync to relays
      updateSetting("balanceHidden", hideBalance);
    } catch {
      // Ignore storage errors
    }
  }, [hideBalance]);

  useEffect(() => {
    if (!user) {
      setProfileSnapshot(null);
      return;
    }

    let canceled = false;

    const loadProfile = async () => {
      try {
        await user.fetchProfile();
      } catch {
        // Ignore fetch errors; we'll still try to read cached profile.
      }

      if (canceled) return;
      if (user.profile) {
        setProfileSnapshot({ ...user.profile });
      }
    };

    loadProfile();

    return () => {
      canceled = true;
    };
  }, [user?.pubkey]);

  const profile =
    (profileSnapshot as {
      displayName?: string;
      display_name?: string;
      name?: string;
      picture?: string;
      image?: string;
    } | null) || user?.profile;
  const displayName =
    profile?.displayName || profile?.display_name || profile?.name || "You";
  const picture = profile?.picture || profile?.image;
  const balanceKnown = walletBalance !== undefined && walletBalance !== null;
  const hasWallet = walletConnected || walletType !== "none";
  const hasUsdb =
    Boolean(walletUsdbBalance) && Number(walletUsdbBalance) > 0;
  const showUsdbPrimary = Boolean(
    walletType === "spark" && walletStableBalanceActive && walletUsdbBalance,
  );
  const balanceText = showUsdbPrimary
    ? `$${walletUsdbBalance}`
    : balanceKnown
      ? walletBalance.toLocaleString()
      : hasWallet || walletLoading
        ? "..."
        : "Set up";
  const walletTypeLabel =
    walletType === "spark"
      ? "Spark Wallet"
      : walletType === "nwc"
        ? "NWC Wallet"
        : walletType === "bitcoin-connect"
          ? "Bitcoin Connect"
          : "No wallet connected";

  return (
    <nav className={`main-nav${collapsed ? " collapsed" : ""}`}>
      <div className="nav-left">
        <img
          src="/assets/wwz_logo_full_horiz.svg"
          alt="Words With Zaps"
          className={`nav-logo full ${onBackToLobby ? "clickable" : ""}`}
          onClick={onBackToLobby}
        />
        <img
          src="/assets/wwz_logo_abbr_horiz.svg"
          alt="Words With Zaps"
          className={`nav-logo abbr ${onBackToLobby ? "clickable" : ""}`}
          onClick={onBackToLobby}
        />
        {collapsible && (
          <button
            type="button"
            className="nav-dock-toggle"
            onClick={toggleCollapsed}
            title={collapsed ? "Show full menu bar" : "Compact menu bar"}
            aria-label={collapsed ? "Show full menu bar" : "Compact menu bar"}
            aria-pressed={collapsed}
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path
                d={collapsed ? "M3 4.5l3 3 3-3" : "M3 7.5l3-3 3 3"}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
      </div>

      <div className="nav-right" ref={menuRef}>
        {onOpenWalletSettings && (
          <div className="wallet-menu-wrap">
            <button
              className={`wallet-status-btn ${hideBalance ? "balance-hidden" : ""}`}
              onClick={() => {
                setWalletMenuOpen((prev) => !prev);
                setMenuOpen(false);
              }}
              title="Wallet"
            >
              <img
                src="/assets/bolt-yellow.svg"
                alt=""
                className={`bolt-icon ${walletConnected ? "connected" : ""}`}
              />
              {!hideBalance && balanceText && (
                <span
                  className={`wallet-balance-text ${showUsdbPrimary ? "usdb" : ""}`}
                >
                  {!showUsdbPrimary && balanceKnown ? (
                    <PopNumber value={walletBalance} />
                  ) : (
                    balanceText
                  )}
                </span>
              )}
            </button>
            {walletMenu.mounted && (
              <div
                className={`wallet-menu t-dropdown ${presenceClass(walletMenu.state)}`}
                data-origin="top-right"
              >
                <div className="wallet-menu-header">
                  {walletType !== "none" && (
                    <WalletTypeIcon walletType={walletType} />
                  )}
                  <span className="wallet-menu-title">{walletTypeLabel}</span>
                </div>
                {walletType === "spark" &&
                  !hideBalance &&
                  (walletStableBalanceActive || hasUsdb) && (
                    <div className="wallet-menu-balances">
                      <div className="wallet-menu-balance-row">
                        <span>Sats</span>
                        <span>
                          {balanceKnown
                            ? walletBalance.toLocaleString()
                            : "..."}
                        </span>
                      </div>
                      <div className="wallet-menu-balance-row usdb">
                        <span>USDB</span>
                        <span>${walletUsdbBalance ?? "0.00"}</span>
                      </div>
                    </div>
                  )}
                {walletType !== "none" && (
                  <button
                    className="menu-item icon-row"
                    onClick={() => {
                      setHideBalance((prev) => !prev);
                    }}
                  >
                    <EyeIcon className="menu-icon" />
                    {hideBalance ? "Show balance" : "Hide balance"}
                  </button>
                )}
                <button
                  className="menu-item open-wallet"
                  onClick={() => {
                    setWalletMenuOpen(false);
                    onOpenWalletSettings();
                  }}
                >
                  Open Wallet
                </button>
              </div>
            )}
          </div>
        )}

        <NotificationBell onOpenGame={onOpenGame} />

        <button
          className="user-button"
          onClick={() => {
            setMenuOpen((prev) => !prev);
            setWalletMenuOpen(false);
          }}
        >
          <UserAvatar
            src={picture}
            alt={String(displayName)}
            className="user-avatar"
          />
          <span className="user-name">{displayName}</span>
          <svg
            className={`menu-hamburger ${menuOpen ? "open" : ""}`}
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M3 4.5h10M3 8h10M3 11.5h10" />
          </svg>
        </button>

        {userMenu.mounted && (
          <div
            className={`user-menu t-dropdown ${presenceClass(userMenu.state)}`}
            data-origin="top-right"
          >
            {onShareGame && (
              <button
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onShareGame();
                }}
              >
                Copy Game Link
              </button>
            )}
            {onBackToLobby && (
              <button
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onBackToLobby();
                }}
              >
                Back to Lobby
              </button>
            )}
            {onOpenProfileSettings && (
              <button
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenProfileSettings();
                }}
              >
                Edit Profile
              </button>
            )}
            {onOpenSupportZap && (
              <button
                className="menu-item support"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenSupportZap();
                }}
              >
                Zap to support!
              </button>
            )}
            {onOpenAbout && (
              <button
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenAbout();
                }}
              >
                About
              </button>
            )}

            <div className="menu-section">
              <div className="menu-section-title">Preferences</div>
              <label className="menu-toggle">
                <input
                  type="checkbox"
                  checked={zapAnimationOn}
                  onChange={(e) => {
                    setZapAnimationOn(e.target.checked);
                    setZapAnimationEnabled(e.target.checked);
                  }}
                />
                <span>Zap animation</span>
              </label>
              <label className="menu-select">
                <span>Open posts in</span>
                <select
                  value={nostrClient}
                  onChange={(e) => {
                    setNostrClient(e.target.value);
                    setDefaultNostrClient(e.target.value);
                  }}
                >
                  {NOSTR_CLIENTS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="menu-section">
              <div className="menu-section-title">Connection</div>
              <div className="menu-info-row">
                <span>Method</span>
                <span>
                  {connectionMethod === "nip07"
                    ? "Extension"
                    : connectionMethod === "private-key"
                      ? "Private Key"
                      : connectionMethod === "nip46"
                        ? "Remote Signer"
                        : "—"}
                </span>
              </div>
              <div className="menu-info-row">
                <span className="relay-label">
                  <WifiIcon className="relay-wifi-icon" />
                  Relays
                </span>
                {onOpenRelayList ? (
                  <button
                    className="menu-link"
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenRelayList();
                    }}
                    title={relayCountTitle}
                  >
                    {relayCountLabel}
                  </button>
                ) : (
                  <span title={relayCountTitle}>{relayCountLabel}</span>
                )}
              </div>
            </div>
            <button
              className="menu-item danger"
              onClick={() => {
                setMenuOpen(false);
                onDisconnect();
              }}
            >
              Disconnect
            </button>
          </div>
        )}
      </div>
    </nav>
  );
}

export default NavBar;
