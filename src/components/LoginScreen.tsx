import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import { NDKPrivateKeySigner, type NDKUser } from "@nostr-dev-kit/ndk";
import { QRCodeSVG } from "qrcode.react";
import {
  classifyPrivateKeyInput,
  decodePrivateKeyInput,
  encryptToNcryptsec,
} from "../nostr/keys";
import {
  publishNewAccountProfile,
  publishNip65RelayList,
} from "../nostr/client";
import {
  STARTER_MAX,
  STARTER_MIN,
  starterPoolOrderedFor,
  starterRelaysFor,
} from "../nostr/relayPolicy";
import type { Nip46Progress, NostrConnectSession } from "../hooks/useNostr";
import {
  BoltIcon,
  LockIcon,
  KeyIcon,
  CameraIcon,
  ClipboardIcon,
  UserIcon,
  RelayIcon,
} from "./icons/LoginIcons";
import { UserAvatar } from "./UserAvatar";
import { ZTileLoader } from "./ZTileLoader";
import { APP_VERSION } from "../version";
import "./LoginScreen.css";

/** "← Back" label used by every step that returns to the previous screen. */
function BackLabel() {
  return (
    <span className="login-back-label">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path
          d="M10 3.5L5.5 8l4.5 4.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      Back
    </span>
  );
}
import Shimmer from "./motion/Shimmer";
import SlidingTabs from "./motion/SlidingTabs";

const ENABLE_NOSTRCONNECT_QR = true;

type LoginView =
  | "main"
  | "nip46-options"
  | "nip46-qr"
  | "nip46-bunker"
  | "nsec-login"
  | "create-keys"
  | "create-profile"
  | "create-relays";

interface GeneratedKeys {
  nsec: string;
  npub: string;
  pubkey: string;
  secretKeyHex: string;
}

interface LoginScreenProps {
  onConnected: () => void;
  user: NDKUser | null;
  isConnecting: boolean;
  error: string | null;
  connect: () => Promise<void>;
  connectWithPrivateKey: (privateKeyHex: string) => Promise<void>;
  connectWithBunker: (bunkerUri: string) => Promise<void>;
  generateKeypair: () => GeneratedKeys;
  startNostrConnect: () => Promise<NostrConnectSession>;
  waitForNostrConnect: (session: NostrConnectSession) => Promise<void>;
  cancelNostrConnect: () => void;
  nip46Progress: Nip46Progress | null;
  /** Opens the About dialog from the version link under the card. */
  onOpenAbout?: () => void;
}

export function LoginScreen({
  onConnected,
  user,
  isConnecting,
  error,
  connect,
  connectWithPrivateKey,
  connectWithBunker,
  generateKeypair,
  startNostrConnect,
  waitForNostrConnect,
  cancelNostrConnect,
  nip46Progress,
  onOpenAbout,
}: LoginScreenProps) {
  const [view, setView] = useState<LoginView>("main");

  // Errors from the signer hook belong to the screen they happened on. Hide
  // them once the user moves to another screen (e.g. a missing extension
  // error shouldn't follow them into the remote signer options).
  const [errorView, setErrorView] = useState<LoginView | null>(null);
  const [prevError, setPrevError] = useState(error);
  const [prevView, setPrevView] = useState(view);
  if (error !== prevError || view !== prevView) {
    setPrevError(error);
    setPrevView(view);
    // A new error is pinned to the current screen; a screen change alone
    // dismisses the old one.
    setErrorView(error !== prevError && error ? view : null);
  }
  const visibleError = error && errorView === view ? error : null;
  const [generatedKeys, setGeneratedKeys] = useState<GeneratedKeys | null>(
    null,
  );
  const [showPrivateKey, setShowPrivateKey] = useState(false);
  const [backupDownloaded, setBackupDownloaded] = useState(false);
  const [backupPassword, setBackupPassword] = useState("");
  const [encryptedBackupKey, setEncryptedBackupKey] = useState<string | null>(
    null,
  );
  const [isEncryptingBackup, setIsEncryptingBackup] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupTab, setBackupTab] = useState<"encrypted" | "nsec">(
    "encrypted",
  );
  const [displayName, setDisplayName] = useState("");
  const [selectedRelays, setSelectedRelays] = useState<string[]>([]);
  const [isPublishingRelays, setIsPublishingRelays] = useState(false);
  const [relayPublishError, setRelayPublishError] = useState<string | null>(
    null,
  );
  const [bunkerUri, setBunkerUri] = useState("");
  const [nsecInput, setNsecInput] = useState("");
  const [ncryptPassword, setNcryptPassword] = useState("");
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [nsecError, setNsecError] = useState<string | null>(null);
  const [nip46Waiting, setNip46Waiting] = useState(false);
  const [nip46Timeout, setNip46Timeout] = useState(40);
  const [copied, setCopied] = useState<string | null>(null);
  const [nostrConnectUri, setNostrConnectUri] = useState<string | null>(null);
  const [qrTimedOut, setQrTimedOut] = useState(false);
  const nostrConnectSessionRef = useRef<NostrConnectSession | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const qrTimeoutRef = useRef<number | null>(null);

  const privateKeyKind = classifyPrivateKeyInput(nsecInput);
  const starterPoolOrder = useMemo(
    () => (generatedKeys ? starterPoolOrderedFor(generatedKeys.pubkey) : []),
    [generatedKeys],
  );

  // Clean up timeouts on unmount
  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearInterval(timeoutRef.current);
      }
      if (qrTimeoutRef.current) {
        clearTimeout(qrTimeoutRef.current);
      }
    };
  }, []);

  const handleExtensionConnect = async () => {
    try {
      await connect();
      onConnected();
    } catch {
      // Error is displayed via the error prop
    }
  };

  const handleCreateAccount = useCallback(() => {
    const keys = generateKeypair();
    setGeneratedKeys(keys);
    setSelectedRelays(starterRelaysFor(keys.pubkey));
    setRelayPublishError(null);
    setIsPublishingRelays(false);
    setBackupPassword("");
    setEncryptedBackupKey(null);
    setBackupError(null);
    setBackupTab("encrypted");
    setBackupDownloaded(false);
    setView("create-keys");
  }, [generateKeypair]);

  const handleNsecLogin = useCallback(async () => {
    const trimmed = nsecInput.trim();
    if (!trimmed) return;
    setNsecError(null);

    const kind = classifyPrivateKeyInput(trimmed);
    if (kind === "ncryptsec" && !ncryptPassword) {
      setNsecError("Please enter the password for your ncryptsec key.");
      return;
    }

    try {
      if (kind === "ncryptsec") {
        setIsDecrypting(true);
        // Yield a frame so "Unlocking..." renders before synchronous scrypt runs
        await new Promise((resolve) => setTimeout(resolve, 20));
      }

      const { secretKeyHex } = decodePrivateKeyInput(trimmed, ncryptPassword);
      setIsDecrypting(false);
      await connectWithPrivateKey(secretKeyHex);
      onConnected();
    } catch (err) {
      setIsDecrypting(false);
      setNsecError(
        err instanceof Error
          ? err.message
          : "Invalid private key. Please check and try again.",
      );
    }
  }, [nsecInput, ncryptPassword, connectWithPrivateKey, onConnected]);

  const downloadEncryptedBackupFile = useCallback(async () => {
    if (!generatedKeys) return;
    setBackupError(null);

    if (!backupPassword) {
      setBackupError(
        "Enter a password to encrypt your key as ncryptsec (recommended).",
      );
      return;
    }

    setIsEncryptingBackup(true);
    try {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const ncryptsec = encryptToNcryptsec(
        generatedKeys.secretKeyHex,
        backupPassword,
      );
      setEncryptedBackupKey(ncryptsec);

      const date = new Date().toISOString().split("T")[0];
      const content = `Words With Zaps - Encrypted Nostr Keys Backup (NIP-49)
Generated: ${new Date().toLocaleString()}

ENCRYPTED PRIVATE KEY (ncryptsec — requires your password to unlock):
${ncryptsec}

PUBLIC KEY (safe to share):
${generatedKeys.npub}

Keep this file and remember your password. Anyone with both can access your account.`;

      const blob = new Blob([content], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `wordswithzaps-ncryptsec-${date}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupDownloaded(true);
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : "Failed to encrypt key backup.",
      );
    } finally {
      setIsEncryptingBackup(false);
    }
  }, [generatedKeys, backupPassword]);

  const downloadBackupFile = useCallback(() => {
    if (!generatedKeys) return;

    const date = new Date().toISOString().split("T")[0];
    const content = `Words With Zaps - Nostr Keys Backup (UNENCRYPTED)
Generated: ${new Date().toLocaleString()}

PRIVATE KEY (keep secret! Unencrypted nsec):
${generatedKeys.nsec}

PUBLIC KEY (safe to share):
${generatedKeys.npub}

WARNING: This key is NOT encrypted. Store it securely or re-export as an encrypted ncryptsec.`;

    const blob = new Blob([content], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `wordswithzaps-keys-${date}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupDownloaded(true);
  }, [generatedKeys]);

  const handleKeysConfirmed = useCallback(() => {
    setView("create-profile");
  }, []);

  const handleProfileSkip = useCallback(() => {
    setDisplayName("");
    setRelayPublishError(null);
    setView("create-relays");
  }, []);

  const handleProfileContinue = useCallback(() => {
    setRelayPublishError(null);
    setView("create-relays");
  }, []);

  const handleToggleStarterRelay = useCallback((url: string) => {
    setRelayPublishError(null);
    setSelectedRelays((prev) => {
      if (prev.includes(url)) {
        return prev.filter((u) => u !== url);
      }
      if (prev.length >= STARTER_MAX) {
        return prev;
      }
      return [...prev, url];
    });
  }, []);

  const handlePublishAndFinishCreate = useCallback(async () => {
    if (!generatedKeys || isPublishingRelays) return;
    if (selectedRelays.length < STARTER_MIN) {
      setRelayPublishError("Keep at least two relays.");
      return;
    }

    setIsPublishingRelays(true);
    setRelayPublishError(null);

    try {
      const signer = new NDKPrivateKeySigner(generatedKeys.secretKeyHex);
      await publishNip65RelayList(
        selectedRelays.map((url) => ({ url, read: true, write: true })),
        {
          skipExistenceCheck: true,
          signer,
          pubkey: generatedKeys.pubkey,
          minRelays: STARTER_MIN,
          maxRelays: STARTER_MAX,
        },
      );

      const trimmedName = displayName.trim();
      if (trimmedName) {
        try {
          await publishNewAccountProfile(trimmedName, {
            signer,
            additionalRelays: selectedRelays,
          });
        } catch (profileErr) {
          console.warn(
            "[LoginScreen] Failed to publish initial profile metadata:",
            profileErr,
          );
        }
      }

      await connectWithPrivateKey(generatedKeys.secretKeyHex);
      onConnected();
    } catch (err) {
      setRelayPublishError(
        err instanceof Error
          ? err.message
          : "Failed to publish relay list. Try again or continue later.",
      );
    } finally {
      setIsPublishingRelays(false);
    }
  }, [
    generatedKeys,
    isPublishingRelays,
    selectedRelays,
    displayName,
    connectWithPrivateKey,
    onConnected,
  ]);

  const handleSkipRelayPublish = useCallback(async () => {
    if (!generatedKeys || isPublishingRelays) return;
    try {
      await connectWithPrivateKey(generatedKeys.secretKeyHex);
      onConnected();
    } catch {
      // Error handled by hook
    }
  }, [generatedKeys, isPublishingRelays, connectWithPrivateKey, onConnected]);

  const handleBunkerConnect = useCallback(async () => {
    if (!bunkerUri.trim()) return;

    setNip46Waiting(true);
    setNip46Timeout(40);

    // Start countdown timer
    timeoutRef.current = window.setInterval(() => {
      setNip46Timeout((prev) => {
        if (prev <= 1) {
          if (timeoutRef.current) {
            clearInterval(timeoutRef.current);
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    try {
      await connectWithBunker(bunkerUri.trim());
      if (timeoutRef.current) {
        clearInterval(timeoutRef.current);
      }
      onConnected();
    } catch {
      if (timeoutRef.current) {
        clearInterval(timeoutRef.current);
      }
      setNip46Waiting(false);
      // Error handled by hook
    }
  }, [bunkerUri, connectWithBunker, onConnected]);

  const handleShowQRCode = useCallback(async () => {
    setView("nip46-qr");
    setQrTimedOut(false);
    try {
      const session = await startNostrConnect();
      setNostrConnectUri(session.uri);
      nostrConnectSessionRef.current = session;
      qrTimeoutRef.current = window.setTimeout(
        () => setQrTimedOut(true),
        30000,
      );

      // Start waiting for connection in background
      waitForNostrConnect(session)
        .then(() => {
          onConnected();
        })
        .catch(() => {
          // Error handled by hook or canceled
        });
    } catch {
      // Error handled by hook
    }
  }, [startNostrConnect, waitForNostrConnect, onConnected]);

  const handleCancelQR = useCallback(() => {
    cancelNostrConnect();
    setNostrConnectUri(null);
    nostrConnectSessionRef.current = null;
    setQrTimedOut(false);
    if (qrTimeoutRef.current) {
      clearTimeout(qrTimeoutRef.current);
      qrTimeoutRef.current = null;
    }
    setView("nip46-options");
  }, [cancelNostrConnect]);

  const handleCancelNip46 = useCallback(() => {
    if (timeoutRef.current) {
      clearInterval(timeoutRef.current);
    }
    setNip46Waiting(false);
    setNip46Timeout(40);
  }, []);

  const copyToClipboard = useCallback((text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
  }, []);

  const resetToMain = useCallback(() => {
    setView("main");
    setGeneratedKeys(null);
    setShowPrivateKey(false);
    setBackupDownloaded(false);
    setBackupPassword("");
    setEncryptedBackupKey(null);
    setBackupError(null);
    setBackupTab("encrypted");
    setDisplayName("");
    setSelectedRelays([]);
    setIsPublishingRelays(false);
    setRelayPublishError(null);
    setBunkerUri("");
    setNsecInput("");
    setNcryptPassword("");
    setIsDecrypting(false);
    setNsecError(null);
    setNip46Waiting(false);
    setNostrConnectUri(null);
    nostrConnectSessionRef.current = null;
    cancelNostrConnect();
    if (timeoutRef.current) {
      clearInterval(timeoutRef.current);
    }
  }, [cancelNostrConnect]);

  const versionLink = onOpenAbout ? (
    <button
      type="button"
      className="login-version"
      onClick={onOpenAbout}
      title="About Words With Zaps"
    >
      v{APP_VERSION}
    </button>
  ) : null;

  // If user is connected, show continue button
  if (user) {
    const profileName =
      user.profile?.displayName ||
      user.profile?.display_name ||
      user.profile?.name;
    return (
      <div className="login-screen">
        <div className="login-card">
          <img
            src="/assets/wwz_logo_stack.svg"
            alt="Words With Zaps"
            className="login-logo"
          />
          <div className="login-connected">
            {profileName ? (
              <>
                <p>Connected as:</p>
                <p className="login-pubkey">{profileName}</p>
              </>
            ) : (
              <div className="login-connecting-state">
                <ZTileLoader />
                <p>
                  <Shimmer text="Connecting..." />
                </p>
              </div>
            )}
            <button className="login-btn" onClick={onConnected}>
              Continue
            </button>
          </div>
        </div>
        {versionLink}
      </div>
    );
  }

  return (
    <div className="login-screen">
      <div className="login-card">
        <img
          src="/assets/wwz_logo_stack.svg"
          alt="Words With Zaps"
          className="login-logo"
        />
        <p className="login-subtitle">A P2P Crossword Game on Nostr</p>

        {visibleError && <div className="login-error">{visibleError}</div>}

        {/* Main View - Option Cards */}
        {view === "main" && (
          <div className="login-options">
            {/* Extension Option */}
            <button
              className="login-option-card extension"
              onClick={handleExtensionConnect}
              disabled={isConnecting}
            >
              <div className="login-option-icon icon-yellow">
                <BoltIcon />
              </div>
              <div className="login-option-content">
                <div className="login-option-title">
                  {isConnecting ? "Connecting..." : "Browser Extension"}
                </div>
                <div className="login-option-desc">
                  Sidecar, Alby, or another <span className="login-nowrap">NIP-07</span> extension
                </div>
              </div>
            </button>

            {/* Remote Signer Option */}
            <button
              className="login-option-card remote"
              onClick={() => setView("nip46-options")}
              disabled={isConnecting}
            >
              <div className="login-option-icon icon-purple">
                <LockIcon />
              </div>
              <div className="login-option-content">
                <div className="login-option-title">Remote Signer</div>
                <div className="login-option-desc">
                  Amber or another <span className="login-nowrap">NIP-46</span> bunker
                </div>
              </div>
            </button>

            {/* Private Key Option */}
            <button
              className="login-option-card nsec"
              onClick={() => setView("nsec-login")}
              disabled={isConnecting}
            >
              <div className="login-option-icon icon-orange">
                <KeyIcon />
              </div>
              <div className="login-option-content">
                <div className="login-option-title">Private Key</div>
                <div className="login-option-desc">
                  Use ncryptsec (recommended) or create keys
                </div>
              </div>
            </button>
          </div>
        )}

        {/* NIP-46 Options */}
        {view === "nip46-options" && (
          <div className="login-expanded">
            <div className="login-expanded-header">
              <div className="login-option-icon icon-purple">
                <LockIcon />
              </div>
              <div className="login-option-title">Remote Signer</div>
            </div>

            <div className="login-suboptions">
              {ENABLE_NOSTRCONNECT_QR && (
                <button className="login-suboption" onClick={handleShowQRCode}>
                  <span className="login-suboption-icon icon-blue">
                    <CameraIcon />
                  </span>
                  <div>
                    <div className="login-suboption-title">Scan QR Code</div>
                    <div className="login-suboption-desc">
                      For Primal mobile and other apps
                    </div>
                  </div>
                </button>
              )}

              <button
                className="login-suboption"
                onClick={() => setView("nip46-bunker")}
              >
                <span className="login-suboption-icon icon-orange">
                  <ClipboardIcon />
                </span>
                <div>
                  <div className="login-suboption-title">Paste Bunker URL</div>
                  <div className="login-suboption-desc">
                    For Amber and other signers
                  </div>
                </div>
              </button>
            </div>

            <button className="login-cancel" onClick={resetToMain}>
              <BackLabel />
            </button>
          </div>
        )}

        {/* NIP-46 QR Code */}
        {ENABLE_NOSTRCONNECT_QR && view === "nip46-qr" && (
          <div className="login-expanded">
            <div className="login-expanded-header">
              <span className="login-suboption-icon icon-blue">
                <CameraIcon />
              </span>
              <div className="login-option-title">Scan with Remote Signer</div>
            </div>

            {nostrConnectUri ? (
              <div className="login-qr-container">
                <div className="login-qr-code">
                  <QRCodeSVG
                    value={nostrConnectUri}
                    size={200}
                    bgColor="#ffffff"
                    fgColor="#000000"
                    level="H"
                    imageSettings={{
                      src: "/favicon.svg",
                      height: 28,
                      width: 28,
                      excavate: true,
                    }}
                  />
                </div>

                <div className="login-qr-uri">
                  <span className="login-qr-uri-text">
                    {nostrConnectUri.substring(0, 32)}...
                  </span>
                  <button
                    className="login-qr-copy"
                    onClick={() =>
                      copyToClipboard(nostrConnectUri, "nostrconnect")
                    }
                  >
                    {copied === "nostrconnect" ? "✓" : "Copy"}
                  </button>
                </div>

                <div className="login-qr-waiting">
                  <ZTileLoader size="sm" />
                  <span>Waiting for connection...</span>
                </div>
                <p className="login-hint">
                  Best with Primal. Amber users should use the Bunker URL flow
                  instead.
                </p>
                {qrTimedOut && (
                  <div className="login-qr-timeout-hint">
                    If your connection is taking too long, try resetting your
                    signer.
                  </div>
                )}
              </div>
            ) : (
              <div className="login-qr-loading">
                <ZTileLoader />
                <p>Generating QR code...</p>
              </div>
            )}

            <button className="login-cancel" onClick={handleCancelQR}>
              <BackLabel />
            </button>
          </div>
        )}

        {/* NIP-46 Bunker URL */}
        {view === "nip46-bunker" && (
          <div className="login-expanded">
            <div className="login-expanded-header">
              <span className="login-suboption-icon icon-orange">
                <ClipboardIcon />
              </span>
              <div className="login-option-title">Paste Bunker URL</div>
            </div>

            {!nip46Waiting ? (
              <>
                <input
                  type="text"
                  className="login-input"
                  placeholder="bunker://..."
                  value={bunkerUri}
                  onChange={(e) => setBunkerUri(e.target.value)}
                />

                <div className="login-btn-row">
                  <button
                    className="login-btn-secondary"
                    onClick={() => setView("nip46-options")}
                  >
                    <BackLabel />
                  </button>
                  <button
                    className="login-btn"
                    onClick={handleBunkerConnect}
                    disabled={!bunkerUri.trim() || isConnecting}
                  >
                    Connect
                  </button>
                </div>

                <p className="login-hint">
                  Paste a bunker:// URL from Amber or another signer
                </p>
              </>
            ) : (
              <div className="login-waiting">
                <ZTileLoader />
                <p className="login-waiting-text">
                  {nip46Progress?.stage === "parsing"
                    ? "Validating bunker URL..."
                    : nip46Progress?.stage === "connecting"
                      ? "Connecting to signer relays..."
                      : nip46Progress?.stage === "auth-url"
                        ? "Open this URL to approve the connection:"
                        : nip46Progress?.stage === "finalizing"
                          ? "Almost there..."
                          : "Waiting for your signer to approve..."}
                </p>
                {nip46Progress?.stage === "auth-url" &&
                  nip46Progress.authUrl && (
                    <a
                      href={nip46Progress.authUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="login-link"
                    >
                      {nip46Progress.authUrl}
                    </a>
                  )}
                <p className="login-waiting-timeout">
                  Timeout in {nip46Timeout}s
                </p>
                <button
                  className="login-btn-secondary"
                  onClick={handleCancelNip46}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}

        {/* Sign in with ncryptsec (recommended) or nsec (discouraged), or create new keys */}
        {view === "nsec-login" && (
          <div className="login-expanded">
            <div className="login-expanded-header">
              <div className="login-option-icon icon-orange">
                <KeyIcon />
              </div>
              <div className="login-option-title">Private Key</div>
            </div>

            {nsecError && <div className="login-error">{nsecError}</div>}

            <input
              type={privateKeyKind === "ncryptsec" ? "text" : "password"}
              className="login-input"
              placeholder="ncryptsec1... (recommended)"
              value={nsecInput}
              onChange={(e) => {
                setNsecInput(e.target.value);
                setNsecError(null);
              }}
              autoComplete="off"
              spellCheck={false}
            />

            {privateKeyKind === "ncryptsec" && (
              <>
                <div className="login-encrypted-note">
                  Encrypted key (<span className="login-nowrap">NIP-49</span>) detected — enter your password to
                  unlock.
                </div>
                <input
                  type="password"
                  className="login-input"
                  placeholder="Enter ncryptsec password"
                  value={ncryptPassword}
                  onChange={(e) => {
                    setNcryptPassword(e.target.value);
                    setNsecError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && ncryptPassword) {
                      handleNsecLogin();
                    }
                  }}
                  autoFocus
                />
              </>
            )}

            {privateKeyKind === "nsec" && (
              <div className="login-security-note">
                <strong>Unencrypted nsec keys are discouraged.</strong> Raw{" "}
                <code>nsec</code> keys have no password protection if exposed.
                For better security, use a browser extension (<span className="login-nowrap">NIP-07</span>), remote
                signer (<span className="login-nowrap">NIP-46</span>), or an encrypted <code>ncryptsec1...</code> key
                instead.
              </div>
            )}

            <div className="login-btn-row">
              <button
                className="login-btn-secondary"
                onClick={resetToMain}
                disabled={isDecrypting || isConnecting}
              >
                <BackLabel />
              </button>
              <button
                className="login-btn"
                onClick={handleNsecLogin}
                disabled={
                  !nsecInput.trim() ||
                  (privateKeyKind === "ncryptsec" && !ncryptPassword) ||
                  isDecrypting ||
                  isConnecting
                }
              >
                {isDecrypting
                  ? "Unlocking..."
                  : isConnecting
                    ? "Connecting..."
                    : privateKeyKind === "nsec"
                      ? "Sign In Anyway"
                      : "Sign In"}
              </button>
            </div>

            <p className="login-hint">
              Use an encrypted <code>ncryptsec1...</code> key (<span className="login-nowrap">NIP-49</span>). Raw{" "}
              <code>nsec1...</code> keys are discouraged. Your key stays on
              this device and is never sent to any server.
            </p>

            <div className="login-divider">
              <span>or</span>
            </div>

            <button
              className="login-btn-create"
              onClick={handleCreateAccount}
              disabled={isDecrypting || isConnecting}
            >
              Create New Account
            </button>
          </div>
        )}

        {/* Create Account - Keys Step */}
        {view === "create-keys" && generatedKeys && (
          <div className="login-expanded">
            <div className="login-expanded-header">
              <span className="login-suboption-icon icon-green">
                <KeyIcon />
              </span>
              <div className="login-option-title">Your New Keys</div>
            </div>

            {backupError && <div className="login-error">{backupError}</div>}

            <div className="login-key-section">
              <div className="login-key-label">
                <span>Public Key</span>
              </div>
              <div className="login-key-box public">
                {generatedKeys.npub}
                <button
                  className="login-key-copy"
                  onClick={() => copyToClipboard(generatedKeys.npub, "npub")}
                >
                  {copied === "npub" ? "✓" : "Copy"}
                </button>
              </div>
            </div>

            {/* Private key backup: encrypted ncryptsec or raw nsec */}
            <div className="login-key-section">
              <div className="login-key-label">
                <span>Private Key Backup</span>
              </div>
              <SlidingTabs
                className="login-backup-tabs"
                tabClassName="login-backup-tab"
                active={backupTab}
                onChange={setBackupTab}
                tabs={[
                  {
                    id: "encrypted",
                    label: (
                      <>
                        Encrypted
                        <span className="login-backup-tab-format">ncryptsec</span>
                      </>
                    ),
                  },
                  {
                    id: "nsec",
                    label: (
                      <>
                        Unencrypted
                        <span className="login-backup-tab-format">nsec</span>
                      </>
                    ),
                  },
                ]}
              />
            </div>

            {backupTab === "encrypted" ? (
              <div className="login-key-section">
                <input
                  type="password"
                  className="login-input login-input-compact"
                  placeholder="Choose a password to encrypt your key"
                  value={backupPassword}
                  onChange={(e) => {
                    setBackupPassword(e.target.value);
                    setBackupError(null);
                  }}
                  disabled={isEncryptingBackup}
                />
                {encryptedBackupKey && (
                  <div className="login-key-box" style={{ marginBottom: "10px" }}>
                    {encryptedBackupKey}
                    <button
                      className="login-key-copy"
                      onClick={() =>
                        copyToClipboard(encryptedBackupKey, "ncryptsec")
                      }
                    >
                      {copied === "ncryptsec" ? "✓" : "Copy"}
                    </button>
                  </div>
                )}
                <button
                  className={`login-backup-btn ${backupDownloaded && encryptedBackupKey ? "downloaded" : ""}`}
                  onClick={downloadEncryptedBackupFile}
                  disabled={!backupPassword || isEncryptingBackup}
                >
                  {isEncryptingBackup
                    ? "Encrypting..."
                    : backupDownloaded && encryptedBackupKey
                      ? "✓ Encrypted Backup Downloaded"
                      : "Encrypt & Download Backup"}
                </button>
                <p className="login-signer-tip">
                  Keep this file and password somewhere safe. To sign in here and
                  in other Nostr apps, import it into a signer like{" "}
                  <a href="https://sidecar.top" target="_blank" rel="noopener noreferrer">
                    Sidecar
                  </a>{" "}
                  (browser extension) or{" "}
                  <a
                    href="https://zapstore.dev/apps/com.greenart7c3.nostrsigner"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Amber
                  </a>{" "}
                  (Android).
                </p>
              </div>
            ) : (
              <div className="login-key-section">
                <div className="login-security-note">
                  Anyone who sees this key controls your account. Store it
                  somewhere safe and private.
                </div>
                <div className="login-key-label">
                  <span>Raw Private Key (nsec)</span>
                  <button
                    className="login-key-toggle"
                    onClick={() => setShowPrivateKey(!showPrivateKey)}
                  >
                    {showPrivateKey ? "Hide" : "Show"}
                  </button>
                </div>
                <div
                  className={`login-key-box ${showPrivateKey ? "" : "masked"}`}
                >
                  {showPrivateKey
                    ? generatedKeys.nsec
                    : "••••••••••••••••••••••••••••••••••••••••••••••••"}
                  <button
                    className="login-key-copy"
                    onClick={() =>
                      copyToClipboard(generatedKeys.nsec, "nsec")
                    }
                  >
                    {copied === "nsec" ? "✓" : "Copy"}
                  </button>
                </div>
                <button
                  type="button"
                  className="login-btn-secondary login-nsec-download"
                  onClick={downloadBackupFile}
                >
                  {backupDownloaded && !encryptedBackupKey
                    ? "✓ nsec Backup Downloaded"
                    : "Download nsec Backup"}
                </button>
              </div>
            )}

            <div className="login-btn-row" style={{ marginTop: "16px" }}>
              <button className="login-btn-secondary" onClick={resetToMain}>
                <BackLabel />
              </button>
              <button
                className="login-btn"
                onClick={handleKeysConfirmed}
                disabled={!backupDownloaded}
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {/* Create Account - Profile Step */}
        {view === "create-profile" && (
          <div className="login-expanded">
            <div className="login-expanded-header">
              <span className="login-suboption-icon icon-blue">
                <UserIcon />
              </span>
              <div className="login-option-title">Set Display Name</div>
            </div>

            <input
              type="text"
              className="login-input"
              placeholder="Display name (optional)"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  handleProfileContinue();
                }
              }}
            />

            <div className="login-btn-row">
              <button
                className="login-btn-secondary"
                onClick={handleProfileSkip}
              >
                Skip
              </button>
              <button className="login-btn" onClick={handleProfileContinue}>
                Continue
              </button>
            </div>
          </div>
        )}

        {/* Create Account - Publish Relay List (NIP-65) Step */}
        {view === "create-relays" && generatedKeys && (
          <div className="login-expanded">
            <div className="login-expanded-header">
              <span className="login-suboption-icon icon-green">
                <RelayIcon />
              </span>
              <div className="login-option-title">
                {displayName.trim()
                  ? "Publish Profile & Relays"
                  : "Publish Your Relay List"}
              </div>
            </div>

            {relayPublishError && (
              <div className="login-error">{relayPublishError}</div>
            )}

            {displayName.trim() && (
              <div className="login-profile-preview">
                <UserAvatar
                  alt={displayName.trim()}
                  className="login-profile-preview-avatar"
                />
                <div className="login-profile-preview-info">
                  <div className="login-profile-preview-name">
                    {displayName.trim()}
                  </div>
                  <div className="login-profile-preview-sub">
                    Public profile (kind:0)
                  </div>
                </div>
              </div>
            )}

            <p className="login-relay-desc">
              Published as your public <span className="login-nowrap">NIP-65</span> relay list so opponents and other
              Nostr apps can find you.
            </p>

            <div className="login-relay-list" role="group" aria-label="Recommended relays">
              {starterPoolOrder.map((relayUrl) => {
                const checked = selectedRelays.includes(relayUrl);
                const disabled =
                  isPublishingRelays ||
                  isConnecting ||
                  (!checked && selectedRelays.length >= STARTER_MAX);
                return (
                  <label
                    key={relayUrl}
                    className={`login-relay-item${checked ? " selected" : ""}${disabled && !checked ? " disabled" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => handleToggleStarterRelay(relayUrl)}
                    />
                    <span className="login-relay-url" dir="ltr" title={relayUrl}>
                      {relayUrl.replace(/^wss:\/\//, "")}
                    </span>
                  </label>
                );
              })}
            </div>

            <p
              className={`login-relay-need${selectedRelays.length < STARTER_MIN ? " warn" : ""}`}
            >
              {selectedRelays.length < STARTER_MIN
                ? "Keep at least two relays."
                : `Choose ${STARTER_MIN}–${STARTER_MAX} relays (${selectedRelays.length} selected).`}
            </p>

            <div className="login-btn-row">
              <button
                className="login-btn-secondary"
                onClick={() => setView("create-profile")}
                disabled={isPublishingRelays || isConnecting}
              >
                <BackLabel />
              </button>
              <button
                className="login-btn"
                onClick={handlePublishAndFinishCreate}
                disabled={
                  selectedRelays.length < STARTER_MIN ||
                  isPublishingRelays ||
                  isConnecting
                }
              >
                {isPublishingRelays
                  ? "Publishing..."
                  : isConnecting
                    ? "Connecting..."
                    : "Publish"}
              </button>
            </div>

            <div className="login-relay-skip-row">
              <button
                type="button"
                className="login-other-options-link"
                onClick={handleSkipRelayPublish}
                disabled={isPublishingRelays || isConnecting}
              >
                I&apos;ll do this later
              </button>
            </div>
          </div>
        )}
      </div>
      {versionLink}
    </div>
  );
}

export default LoginScreen;
