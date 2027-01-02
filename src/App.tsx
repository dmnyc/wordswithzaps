import {
  useState,
  useEffect,
  useCallback,
  useRef,
  useSyncExternalStore,
  Suspense,
  useLayoutEffect,
} from "react";
import { gameOfUrl, isGamePath } from "./utils/gameCode";
import { addressFor } from "./utils/shareUrl";
import { inviterInUrl, isInvitePath, isNewInvitePath, keyOfName, keyOfNpub } from "./utils/invite";
import { shortNpub } from "./utils/shortNpub";
import { useNostr } from "./hooks/useNostr";
import { useWallet } from "./hooks/useWallet";
import { loadWordList } from "./engine/loadWordList";
import { fetchGamePlayers, loadCachedGames } from "./nostr/games";
import { fetchProfile, normalizePubkey } from "./nostr/profiles";
import type { ShowToast, ToastAction, ToastTone } from "./wallet/paymentOutcome";
import { getCurrentUser } from "./nostr/client";
import LoginScreen from "./components/LoginScreen";
import { followAccount } from "./utils/otherTabs";
import { getIntroState, subscribeToIntro } from "./stores/introLogoStore";
import Lobby from "./components/Lobby";
import GameView, { type ThreadRequest } from "./components/GameView";
import type { OpenGameHandler } from "./types/game";
import NavBar from "./components/NavBar";
import BugReportModal from "./components/BugReportModal";
import AboutModal, { type AboutTab } from "./components/AboutModal";
import PrizeTilesModal from "./components/PrizeTilesModal";
import GameRulesModal from "./components/GameRulesModal";
import RelayListModal from "./components/RelayListModal";
import ThreadQuestionModal from "./components/ThreadQuestionModal";
import ZapAnimation from "./components/ZapAnimation";
import { sendPayment } from "./wallet/walletManager";
import { rebroadcastGame } from "./nostr/games";
import { NostrSync } from "./nostr/NostrSync";
import { findOpenGameWith, findStartedRematch } from "./utils/userGames";
import { findMyOpponent } from "./utils/findMyOpponent";
import { nostrClientById, noteLinkIn } from "./utils/nostrClients";
import { getDefaultNostrClient } from "./settings/appSettings";
import {
  AcceptInviteModal,
  FollowPlayerModal,
  InviteFriendModal,
  NewGameModal,
  type Inviter,
  type NewGame,
} from "./components/Invite";
import { openNotifications } from "./stores/notificationStore";
import { startSubscriptions, stopSubscriptions } from "./nostr/zapReceipts";
import {
  getUserGamesSnapshot,
  subscribeUserGames,
  startUserGamesSync,
  stopUserGamesSync,
} from "./stores/userGamesStore";
import { startPracticeSync, stopPracticeSync } from "./practice/practiceSync";
import { startCounting, stopCounting } from "./prizes/oldGames";
import { resetComputerWins, stopPrizeLedger } from "./prizes/prizeStore";
import type { PracticeDifficulty } from "./prizes/ledger";
import {
  createPracticeSession,
  isUntouchedSession,
  loadPracticeSession,
  markPracticeInGame,
  savePracticeSession,
  type PracticeSessionData,
} from "./practice/practiceStore";
import { clearGamestrCache } from "./nostr/gamestr";
import { getLateSignerAnswers, subscribeToLateSignerAnswers } from "./nostr/signerCheck";
import { getZapAnimationEnabled } from "./settings/appSettings";
import { getSignerDisplayLabel } from "./utils/signerEnvironment";
import { publishAnonymousAccount } from "./nostr/anonymousAccount";
import { detectSignerEnvironment } from "./utils/signerEnvironment";
import { takeMoveKeyReload } from "./utils/moveKeyReload";
import { clearAnonymousAccount, useAnonymousAccount } from "./stores/anonymousStore";
import { prefersCalm } from "./utils/calm";
import { otherPlayer } from "./utils/otherPlayer";
import "./index.css";
import "./gold.css";

/** Longest the lobby says "Looking for your wallet" before offering setup. */
const WALLET_CHECK_MAX_MS = 15_000;

/** The zap animation plays unless the user turned it off or wants less movement. */
function zapAnimationAllowed(): boolean {
  return getZapAnimationEnabled() && !prefersCalm();
}

// Rarely opened, heavy panels load on first use instead of with the app.
const WalletSettings = lazyScreen(() => import("./components/WalletSettings"));
const ProfileSettings = lazyScreen(() => import("./components/ProfileSettings"));
const KeyBackupModal = lazyScreen(() => import("./components/KeyBackupModal"));
const MoveKeyModal = lazyScreen(() => import("./components/MoveKeyModal"));
const DisconnectModal = lazyScreen(() => import("./components/DisconnectModal"));
const KeepAccountModal = lazyScreen(() =>
  import("./components/AnonymousModals").then((m) => ({ default: m.KeepAccountModal })),
);
const LeaveAnonymousModal = lazyScreen(() =>
  import("./components/AnonymousModals").then((m) => ({ default: m.LeaveAnonymousModal })),
);
const NoteComposer = lazyScreen(() => import("./components/NoteComposer"));
/** How often to retry publishing an anonymous profile that hasn't gone out. */
const ANONYMOUS_PUBLISH_RETRY_MS = 30_000;
import { usePresence } from "./hooks/usePresence";
import AppToast from "./components/motion/AppToast";
import { onStealthSwitch } from "./settings/theme";
import ComposeFab from "./components/ComposeFab";
import { checkHandleOffer } from "./stores/handleOfferStore";
import { lazyScreen } from "./components/lazyScreen";
import { startUpdateChecks } from "./stores/updateStore";
import { safeToReload } from "./utils/safeToReload";
import { markGameOpened } from "./stores/openedGamesStore";
import TurnOnZapsModal from "./components/TurnOnZapsModal";
import { useNewProfile } from "./hooks/useNewProfile";
import { remindAboutZaps, takeZapReminder } from "./wallet/turnOnZaps";
import { useFollowPrompt } from "./hooks/useFollowPrompt";
import { useBusy } from "./hooks/useBusy";
import { setNewLook } from "./settings/newLook";
import { listenForSound, playSound } from "./sounds/player";
import { loadListedKeys, useListedKey, wasListed } from "./hooks/useListedKey";
import { ANNOUNCER_PUBKEY, EARLY_ACCESS } from "./settings/earlyAccess";

const CAN_MAKE_WALLET = Boolean(import.meta.env.VITE_BREEZ_SPARK_API_KEY);

type Screen = "login" | "lobby" | "game";

interface GameSession {
  gameId: string;
  opponentPubkey: string;
  mode?: "people" | "practice";
  practiceDifficulty?: PracticeDifficulty;
  /** Open the game thread at this post; a new object each time it's asked. */
  threadRequest?: ThreadRequest;
}

function buildMismatchMessage(playerLabels: string[], me: string): string {
  const between =
    playerLabels.length === 2
      ? `${playerLabels[0]} and ${playerLabels[1]}`
      : playerLabels.join(", ");
  return `This game is for ${between}. You're signed in as ${me}.`;
}

function App() {
  const [screen, setScreen] = useState<Screen>("login");
  const [gameSession, setGameSession] = useState<GameSession | null>(null);
  const [, setDictionaryLoaded] = useState(false);
  const [prefillGameId, setPrefillGameId] = useState<string | null>(null);
  const [prefillHintPubkey, setPrefillHintPubkey] = useState<string | null>(
    null,
  );
  /** What's on screen, so a slow lookup doesn't take the player away from it. */
  const placeRef = useRef("");
  placeRef.current = `${screen} ${gameSession?.gameId ?? ""}`;
  /** Goes up with each game opened: only the last one asked for opens. */
  const openRequestRef = useRef(0);
  const [prefillError, setPrefillError] = useState<string | null>(null);
  // Opened at `/with`: sign in, then straight to their own invite.
  const [inviting, setInviting] = useState(() => isNewInvitePath(window.location.pathname));
  // Who sent the invite link this was opened from, until its game is open.
  const [inviter, setInviter] = useState<Inviter | null>(null);
  const [inviteStartsItself, setInviteStartsItself] = useState(false);
  const [accountMadeHere, setAccountMadeHere] = useState(false);
  // The last step of signing up, and once more after the first move if skipped.
  const [zapsAsk, setZapsAsk] = useState<{ signUp: boolean; done?: () => void } | null>(null);
  const [inviteStarting, setInviteStarting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const inviteBusyRef = useRef(false);
  const inviteGameId = useSyncExternalStore(subscribeUserGames, () =>
    inviter ? findOpenGameWith(getUserGamesSnapshot().games, inviter.pubkey)?.gameId : undefined,
  );
  const [pendingEnrichment, setPendingEnrichment] = useState<{
    players: string[];
    myPubkey: string;
  } | null>(null);
  const [toast, setToast] = useState<{
    id: number;
    message: string;
    tone?: ToastTone;
    action?: ToastAction;
  } | null>(null);
  // The last toast stays on screen while it animates out.
  const [lastToast, setLastToast] = useState<typeof toast>(null);
  const toastIdRef = useRef(0);
  const toastPresence = usePresence(Boolean(toast), 250);
  useEffect(() => {
    if (toast) setLastToast(toast);
  }, [toast]);
  const shownToast = toast ?? lastToast;
  const toastTimeoutRef = useRef<number | null>(null);

  const {
    isConnected,
    user,
    disconnect,
    connect,
    connectWithPrivateKey,
    connectWithBunker,
    generateKeypair,
    startNostrConnect,
    waitForNostrConnect,
    cancelNostrConnect,
    moveKeyToExtension,
    isConnecting,
    error,
    authMethod,
    relayCount,
    temporaryRelayCount,
    relayUrls,
    connectedRelayUrls,
    nip46Progress,
  } = useNostr();
  const {
    state: walletState,
    isReady: walletReady,
    bitcoinConnectConnected,
    restoreWalletForUser,
    suspendSession: suspendWalletSession,
  } = useWallet();
  // Set while the signed-in player is playing anonymously.
  const deviceAnonymousAccount = useAnonymousAccount();
  const anonymousAccount =
    user && deviceAnonymousAccount?.pubkey === user.pubkey ? deviceAnonymousAccount : null;
  const isAnonymous = Boolean(anonymousAccount);
  const [anonymousDialog, setAnonymousDialog] = useState<"keep" | "leave" | null>(null);
  const [showKeyBackup, setShowKeyBackup] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const handleBackUpKey = useCallback(() => setShowKeyBackup(true), []);
  // Extensions are for computers, and only a key held here needs moving.
  const canMoveKey =
    Boolean(user) &&
    !isAnonymous &&
    authMethod === "private-key" &&
    !detectSignerEnvironment().isMobile;
  const [showMoveKey, setShowMoveKey] = useState(takeMoveKeyReload);
  const handleMoveKey = useCallback(() => setShowMoveKey(true), []);
  const handleKeepAccount = useCallback(() => setAnonymousDialog("keep"), []);
  const [showNoteComposer, setShowNoteComposer] = useState(false);
  const isOwner = !isAnonymous && user?.pubkey === ANNOUNCER_PUBKEY;
  // For announcements from the app.
  const canAnnounce = isOwner;
  const isTester = useListedKey(isAnonymous ? null : user?.pubkey);
  // Prize tiles and Practice: everyone but anonymous players.
  const hasPrizesAndPractice = !isAnonymous && (!EARLY_ACCESS || isTester);
  useEffect(() => {
    void checkHandleOffer(isConnected && isTester && user?.pubkey ? user.pubkey : null);
  }, [isConnected, isTester, user?.pubkey]);
  // The 2.0 look: styles under :root[data-look="2"]. Everyone's since 2.0.
  const hasNewLook = !EARLY_ACCESS || isTester;
  useLayoutEffect(() => {
    setNewLook(hasNewLook);
    return () => setNewLook(false);
  }, [hasNewLook]);
  useEffect(listenForSound, []);

  // Usually published before sign-in; this covers starting offline.
  useEffect(() => {
    if (!anonymousAccount || anonymousAccount.published) return;
    const publish = () =>
      void publishAnonymousAccount(anonymousAccount).catch((err) =>
        console.warn("[App] Anonymous profile not published yet:", err),
      );
    publish();
    const id = window.setInterval(publish, ANONYMOUS_PUBLISH_RETRY_MS);
    return () => window.clearInterval(id);
  }, [anonymousAccount]);

  const [walletRestoredForPubkey, setWalletRestoredForPubkey] = useState<
    string | null
  >(null);
  const [showWalletSettings, setShowWalletSettings] = useState(false);
  const [walletAtAddress, setWalletAtAddress] = useState(false);
  const [showProfileSettings, setShowProfileSettings] = useState(false);
  // About and Support share one dialog; the tab is kept while it animates out.
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [reportingBug, setReportingBug] = useState(false);
  const [showPrizeTiles, setShowPrizeTiles] = useState(false);
  const handleOpenPrizeTiles = useCallback(() => setShowPrizeTiles(true), []);
  // How to Play from the menu, so the rules are reachable outside a game.
  const [showRules, setShowRules] = useState(false);
  const handleOpenRules = useCallback(() => setShowRules(true), []);
  const handleCloseRules = useCallback(() => setShowRules(false), []);
  const handleClosePrizeTiles = useCallback(() => setShowPrizeTiles(false), []);
  const [aboutTab, setAboutTab] = useState<AboutTab>("about");
  const [showRelayListModal, setShowRelayListModal] = useState(false);
  const [showZapAnimation, setShowZapAnimation] = useState(false);
  const creatorZapReturnRef = useRef<null | (() => void)>(null);
  const walletType = walletState.providerType;

  const handleOpenWalletSettings = useCallback(() => {
    setWalletAtAddress(false);
    setShowWalletSettings(true);
  }, []);

  const handleOpenZapAddress = useCallback(() => {
    setWalletAtAddress(true);
    setShowWalletSettings(true);
  }, []);

  const handleCloseWalletSettings = useCallback(() => {
    setShowWalletSettings(false);
  }, []);

  const handleOpenProfileSettings = useCallback(() => {
    setShowProfileSettings(true);
  }, []);

  const handleCloseProfileSettings = useCallback(() => {
    setShowProfileSettings(false);
  }, []);

  // "Zap to support" opens the dialog on the Support tab. An optional
  // onReturn (e.g. the Game Over screen) reopens the caller when it closes.
  const handleOpenCreatorZap = useCallback((onReturn?: () => void) => {
    creatorZapReturnRef.current = onReturn || null;
    setAboutTab("support");
    setShowAboutModal(true);
  }, []);

  const handleOpenAbout = useCallback(() => {
    creatorZapReturnRef.current = null;
    setAboutTab("about");
    setShowAboutModal(true);
  }, []);

  const handleReportBug = useCallback(() => {
    setShowAboutModal(false);
    setReportingBug(true);
  }, []);

  const handleCloseAbout = useCallback(() => {
    setShowAboutModal(false);
    const returnCallback = creatorZapReturnRef.current;
    creatorZapReturnRef.current = null;
    if (returnCallback) {
      returnCallback();
    }
  }, []);

  const handleOpenRelayList = useCallback(() => {
    setShowRelayListModal(true);
  }, []);

  const handleCloseRelayList = useCallback(() => {
    setShowRelayListModal(false);
  }, []);

  const hideToast = useCallback(() => {
    if (toastTimeoutRef.current) window.clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = null;
    setToast(null);
  }, []);

  const showToast = useCallback<ShowToast>(
    (message, tone = "success", action) => {
      toastIdRef.current += 1;
      setToast({ id: toastIdRef.current, message, tone, action });
      if (tone === "error") playSound("problem");
      if (toastTimeoutRef.current) {
        window.clearTimeout(toastTimeoutRef.current);
      }
      // One with a button stays long enough to read and press.
      toastTimeoutRef.current = window.setTimeout(hideToast, action ? 12000 : 3500);
    },
    [hideToast],
  );

  // A toast's button acts for whoever was signed in when it appeared.
  useEffect(() => () => setToast((shown) => (shown?.action ? null : shown)), [user?.pubkey]);

  useEffect(() => onStealthSwitch((message) => showToast(message, "info")), [showToast]);

  const handleZapCreator = useCallback(
    async (amount: number) => {
      const result = await sendPayment("daniel@breez.tips", {
        amount,
        comment: "Words With Zaps - thanks for the game!",
      });
      if (!result.success) {
        const message = result.error || "Zap failed";
        showToast(message, result.unconfirmed ? "info" : "error");
        throw new Error(message);
      }
      playSound("zapSent");
      if (zapAnimationAllowed()) setShowZapAnimation(true);
      showToast(`Sent ${amount} sat${amount === 1 ? "" : "s"}!`, "success");
    },
    [showToast],
  );

  useEffect(
    () => () => {
      if (toastTimeoutRef.current) {
        window.clearTimeout(toastTimeoutRef.current);
      }
    },
    [],
  );

  useEffect(() => startUpdateChecks(safeToReload), []);
  useEffect(() => followAccount(() => getCurrentUser()?.pubkey ?? null), []);
  // Signing in may mean a trip to a signer app and back.
  useBusy(screen === "login" || Boolean(inviter));

  // Load the word list, then draw again so a word waiting on the board is checked.
  useEffect(() => {
    void loadWordList().then(() => setDictionaryLoaded(true));
  }, []);

  // Update screen based on connection status
  useEffect(() => {
    if (!isConnected && screen !== "login") {
      setScreen("login");
    }
  }, [isConnected, screen]);

  // Once a day the logo gets its two seconds before the lobby. A tap skips it.
  const introOver = useSyncExternalStore(subscribeToIntro, getIntroState) === "done";
  useEffect(() => {
    if (isConnected && screen === "login" && !prefillGameId && introOver) {
      // The connection is up a moment before the hook has the user.
      const pubkey = user?.pubkey ?? getCurrentUser()?.pubkey;
      const saved = pubkey ? loadPracticeSession(pubkey) : null;
      if (!inviting && pubkey && saved?.inGame && saved.state.meta.status === "active") {
        // Back to the Practice game they were in, once the user is here.
        if (!user && (!EARLY_ACCESS || wasListed(pubkey))) return;
        if (hasPrizesAndPractice) {
          setGameSession({
            gameId: saved.state.meta.gameId,
            opponentPubkey: saved.state.meta.playerTwo,
            mode: "practice",
            practiceDifficulty: saved.difficulty,
          });
          setScreen("game");
          return;
        }
      }
      setScreen("lobby");
    }
  }, [isConnected, screen, prefillGameId, introOver, user?.pubkey, hasPrizesAndPractice, inviting]);

  // Taken off the list in the middle of a Practice game: back to the lobby.
  const inPractice = gameSession?.mode === "practice";
  useEffect(() => {
    if (!inPractice || hasPrizesAndPractice) return;
    setGameSession(null);
    setScreen((current) => (current === "game" ? "lobby" : current));
  }, [inPractice, hasPrizesAndPractice]);

  // Reads wait for the signer to confirm the account. When it answers only
  // after they gave up, the effects that start them run again.
  const lateSignerAnswers = useSyncExternalStore(
    subscribeToLateSignerAnswers,
    getLateSignerAnswers,
  );

  useEffect(() => {
    if (!isConnected || !user?.pubkey) {
      setWalletRestoredForPubkey(null);
      return;
    }
    let canceled = false;
    const pubkey = user.pubkey;
    restoreWalletForUser(pubkey)
      .catch(() => {})
      .finally(() => {
        if (!canceled) {
          setWalletRestoredForPubkey(pubkey);
        }
      });
    return () => {
      canceled = true;
    };
  }, [isConnected, restoreWalletForUser, user?.pubkey, lateSignerAnswers]);

  // True from sign-in until the saved-wallet restore has finished, so the UI
  // can say it's looking instead of asking a returning user to set one up.
  // Capped at WALLET_CHECK_MAX_MS so a slow relay can't hide the prompt forever.
  const [walletCheckExpiredFor, setWalletCheckExpiredFor] = useState<
    string | null
  >(null);
  const walletChecking =
    isConnected &&
    !isAnonymous &&
    !!user?.pubkey &&
    walletCheckExpiredFor !== user.pubkey &&
    (walletRestoredForPubkey !== user.pubkey || !!walletState.loading);

  useEffect(() => {
    if (!walletChecking || !user?.pubkey) return;
    const pubkey = user.pubkey;
    const timer = window.setTimeout(
      () => setWalletCheckExpiredFor(pubkey),
      WALLET_CHECK_MAX_MS,
    );
    return () => window.clearTimeout(timer);
  }, [walletChecking, user?.pubkey]);

  // Read the game from the address on first load. Older links also carry the
  // inviter's pubkey (`p`), to look on their relays too.
  useEffect(() => {
    const url = new URL(window.location.href);
    const gameId = gameOfUrl(url);
    const rawHint = url.searchParams.get("p");
    if (gameId) {
      setPrefillGameId(gameId);
    } else if (isGamePath(url.pathname)) {
      setPrefillError("That game link isn't complete.");
      window.history.replaceState({}, "", addressFor(null, url.href));
    }
    if (rawHint) {
      const normalizedHint = normalizePubkey(rawHint.trim());
      if (normalizedHint) {
        setPrefillHintPubkey(normalizedHint);
      }
    }
  }, []);

  // An invite link: find out who sent it, then show their profile once it's in.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!isInvitePath(url.pathname) || isNewInvitePath(url.pathname)) return;
    const who = inviterInUrl(url);
    const broken = () => {
      setPrefillError("That invite link isn't complete.");
      window.history.replaceState({}, "", addressFor(null, window.location.href));
    };
    if (!who) return broken();
    let live = true;
    const npubKey = keyOfNpub(who);
    const found = npubKey
      ? Promise.resolve(npubKey)
      : loadListedKeys().then((file) => keyOfName(file, who));
    found
      .then(async (pubkey) => {
        if (!live) return;
        if (!pubkey) return broken();
        setInviter({ pubkey, name: npubKey ? "A friend" : who });
        const profile = await fetchProfile(pubkey).catch(() => null);
        const name = profile?.displayName || profile?.name;
        if (!live || !profile) return;
        setInviter((current) =>
          current?.pubkey === pubkey
            ? { pubkey, name: name || current.name, picture: profile.picture }
            : current,
        );
      })
      .catch(() => {
        if (live) setPrefillError("Couldn't open that invite. Reload to try again.");
      });
    return () => {
      live = false;
    };
  }, []);

  // Auto-join game when a link is provided
  useEffect(() => {
    if (!prefillGameId || !isConnected || screen === "game") {
      return;
    }

    const user = getCurrentUser();
    if (!user?.pubkey) return;

    let canceled = false;

    const resolveOpponent = async () => {
      try {
        let meta = await fetchGamePlayers(
          prefillGameId,
          prefillHintPubkey || undefined,
        );

        // Fallback: if relays didn't return the event in time, use the
        // local lobby cache. The user already sees the game in their list,
        // so the players are known even when the d-tag query times out.
        if (!meta || meta.players.length === 0) {
          const cached = loadCachedGames(user.pubkey).find(
            (g) => g.gameId === prefillGameId,
          );
          if (cached && cached.players.length > 0) {
            meta = {
              players: cached.players,
              updatedAt: cached.updatedAt,
              eventId: cached.eventId,
            };
          }
        }

        if (!meta || meta.players.length === 0) {
          if (!canceled) {
            setPrefillGameId(null);
            setPrefillHintPubkey(null);
            setPrefillError(
              "Game not found on relays yet. Ask your opponent to rebroadcast, or join manually below.",
            );
            setScreen("lobby");
          }
          return;
        }

        if (!meta.players.includes(user.pubkey)) {
          if (canceled) return;
          const initialLabels = meta.players.map(shortNpub);
          setPrefillGameId(null);
          setPrefillHintPubkey(null);
          setPrefillError(
            buildMismatchMessage(initialLabels, shortNpub(user.pubkey)),
          );
          window.history.replaceState({}, "", addressFor(null, window.location.href));
          setScreen("lobby");
          setPendingEnrichment({
            players: meta.players,
            myPubkey: user.pubkey,
          });
          return;
        }

        const opponent =
          meta.players.find((p) => p !== user.pubkey) || meta.players[0];
        if (!opponent) {
          if (!canceled) {
            setPrefillGameId(null);
            setPrefillHintPubkey(null);
            setPrefillError("Could not determine opponent for this game.");
            setScreen("lobby");
          }
          return;
        }

        if (!canceled) {
          setGameSession({
            gameId: prefillGameId,
            opponentPubkey: opponent,
          });
          setScreen("game");
        }
      } catch (err) {
        if (!canceled) {
          setPrefillGameId(null);
          setPrefillHintPubkey(null);
          setPrefillError(
            err instanceof Error ? err.message : "Failed to open game link.",
          );
          setScreen("lobby");
        }
      }
    };

    resolveOpponent();

    return () => {
      canceled = true;
    };
  }, [prefillGameId, prefillHintPubkey, isConnected, screen]);

  // Enrich the "wrong account" error with display names once profiles load
  useEffect(() => {
    if (!pendingEnrichment) return;
    const { players, myPubkey } = pendingEnrichment;
    let canceled = false;
    Promise.all([
      ...players.map((pk) => fetchProfile(pk).catch(() => null)),
      fetchProfile(myPubkey).catch(() => null),
    ]).then((profiles) => {
      if (canceled) return;
      const labelFor = (
        pk: string,
        profile: { displayName?: string; name?: string } | null,
      ) => profile?.displayName || profile?.name || shortNpub(pk);
      const playerProfiles = profiles.slice(0, players.length);
      const myProfile = profiles[profiles.length - 1];
      const enrichedLabels = players.map((pk, i) =>
        labelFor(pk, playerProfiles[i]),
      );
      setPrefillError(
        buildMismatchMessage(enrichedLabels, labelFor(myPubkey, myProfile)),
      );
      setPendingEnrichment(null);
    });
    return () => {
      canceled = true;
    };
  }, [pendingEnrichment]);

  // Start/stop zap notification & user game subscriptions based on connection state
  useEffect(() => {
    if (isConnected && user?.pubkey) {
      startSubscriptions(user.pubkey);
      startUserGamesSync(user.pubkey);
    } else {
      stopSubscriptions();
      openNotifications(null);
      stopUserGamesSync();
    }
    return () => {
      stopSubscriptions();
      stopUserGamesSync();
    };
  }, [isConnected, user?.pubkey, lateSignerAnswers]);

  // Asked for early: prize tiles count games as they load, so the ledger should
  // be running before the first ones arrive.
  useEffect(() => {
    loadListedKeys().catch(() => {});
  }, []);

  const keyIsHere = authMethod === "private-key";
  // Anonymous players have no prize tiles or computer games. Keeping the account starts them.
  useEffect(() => {
    if (!isConnected || !user?.pubkey || !hasPrizesAndPractice) return;
    void startCounting(user.pubkey, keyIsHere);
    void startPracticeSync(user.pubkey);
    return () => {
      stopCounting();
      stopPrizeLedger();
      stopPracticeSync();
    };
  }, [isConnected, user?.pubkey, hasPrizesAndPractice, keyIsHere, lateSignerAnswers]);

  const handleConnected = (newAccount = false) => {
    if (newAccount) {
      setInviteStartsItself(true);
      if (CAN_MAKE_WALLET) setZapsAsk({ signUp: true });
    }
    setAccountMadeHere(newAccount);
    setScreen("lobby");
  };

  // Opening a game with a person: Practice waits in the lobby.
  const leavePractice = () => {
    const current = getCurrentUser();
    if (current?.pubkey) markPracticeInGame(current.pubkey, false);
  };

  const handleGameStart = (gameId: string, opponentPubkey: string) => {
    leavePractice();
    setGameSession({ gameId, opponentPubkey, mode: "people" });
    setScreen("game");
  };

  // Someone who hasn't asked for a game gets one only after a second look.
  const [newGame, setNewGame] = useState<NewGame | null>(null);
  const [newGameStarting, setNewGameStarting] = useState(false);
  const [newGameError, setNewGameError] = useState<string | null>(null);
  const newGameBusyRef = useRef(false);
  // Signed out or switched accounts: the question was for someone else.
  useEffect(() => setNewGame(null), [user?.pubkey]);
  const askNewGame = (game: NewGame) => {
    setNewGameError(null);
    setNewGame(game);
  };

  /** Open the rematch the opponent already started, if they did. */
  const openStartedRematch = (finishedGameId: string, opponentPubkey: string): boolean => {
    const started = findStartedRematch(
      getUserGamesSnapshot().games,
      finishedGameId,
      opponentPubkey,
    );
    if (started) handleGameStart(started.gameId, opponentPubkey);
    return Boolean(started);
  };

  const handleRematch = (finishedGameId: string, opponentPubkey: string) => {
    if (openStartedRematch(finishedGameId, opponentPubkey)) return;
    askNewGame({ opponent: { pubkey: opponentPubkey }, finishedGameId });
  };

  const handleStartNewGame = async () => {
    const pubkey = user?.pubkey;
    if (!pubkey || !newGame || newGameBusyRef.current) return;
    const { opponent, finishedGameId } = newGame;
    // They may have started it while you were deciding.
    if (finishedGameId && openStartedRematch(finishedGameId, opponent.pubkey)) {
      setNewGame(null);
      return;
    }
    newGameBusyRef.current = true;
    setNewGameStarting(true);
    setNewGameError(null);
    try {
      const { gameId } = await NostrSync.createGame(pubkey, opponent.pubkey, {
        rematch: Boolean(finishedGameId),
      });
      // Signed out or switched accounts while the signer was answering.
      if (getCurrentUser()?.pubkey !== pubkey) {
        setNewGame(null);
        return;
      }
      setNewGame(null);
      handleGameStart(gameId, opponent.pubkey);
      playSound("gameStart");
    } catch (err) {
      console.error("Failed to start a game:", err);
      setNewGameError("Couldn't start the game. Try again.");
    } finally {
      newGameBusyRef.current = false;
      setNewGameStarting(false);
    }
  };

  // Skipped at sign-up: asked once more before their first move is announced.
  const askAboutZapsOnce = () => {
    const pubkey = user?.pubkey;
    if (!pubkey || isAnonymous || !takeZapReminder(pubkey)) return null;
    if (walletReady || walletState.connected || bitcoinConnectConnected) return null;
    return new Promise<void>((done) => setZapsAsk({ signUp: false, done }));
  };
  // Signed out in the middle of it.
  useEffect(() => {
    if (!isConnected) setZapsAsk(null);
  }, [isConnected]);

  useNewProfile(isConnected && !isAnonymous ? user?.pubkey : undefined, (message) =>
    showToast(message, "info"),
  );

  const closeNewInvite = () => {
    setInviting(false);
    window.history.replaceState({}, "", addressFor(null, window.location.href));
  };

  const closeInvite = () => {
    setInviter(null);
    setInviteError(null);
    window.history.replaceState({}, "", addressFor(null, window.location.href));
  };

  const openGameId =
    screen === "game" && gameSession?.mode !== "practice" ? gameSession?.gameId : undefined;
  useEffect(() => {
    if (user?.pubkey && openGameId) markGameOpened(user.pubkey, openGameId);
  }, [user?.pubkey, openGameId]);

  const followPrompt = useFollowPrompt({
    me: isConnected && !isAnonymous ? user?.pubkey : undefined,
    opponent: openGameId && gameSession?.opponentPubkey,
    inviter: inviter?.pubkey,
    madeHere: accountMadeHere,
    inLobby: screen === "lobby",
    // The thread, or a finished game's result, is already on screen.
    waitForLobby:
      Boolean(gameSession?.threadRequest) ||
      getUserGamesSnapshot().games.some(
        (g) => g.gameId === gameSession?.gameId && g.status !== undefined && g.status !== "active",
      ),
  });

  // Whoever opens the link starts the game: it's encrypted to both players,
  // so it can't exist before they have an account.
  const handleAcceptInvite = async () => {
    const pubkey = user?.pubkey;
    if (!pubkey || !inviter || inviteBusyRef.current) return;
    if (inviteGameId) {
      closeInvite();
      handleGameStart(inviteGameId, inviter.pubkey);
      return;
    }
    inviteBusyRef.current = true;
    setInviteStarting(true);
    setInviteError(null);
    try {
      const { gameId } = await NostrSync.createGame(pubkey, inviter.pubkey, { invited: true });
      if (getCurrentUser()?.pubkey !== pubkey) return;
      closeInvite();
      handleGameStart(gameId, inviter.pubkey);
      playSound("gameStart");
      showToast("Game started. You go first.", "success");
    } catch (err) {
      console.error("Failed to start the invited game:", err);
      setInviteError("Couldn't start the game. Try again.");
    } finally {
      inviteBusyRef.current = false;
      setInviteStarting(false);
    }
  };

  // Someone who just made an account has already chosen to play.
  useEffect(() => {
    if (zapsAsk || !inviteStartsItself || !inviter || !isConnected || !user?.pubkey) return;
    setInviteStartsItself(false);
    void handleAcceptInvite();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zapsAsk, inviteStartsItself, inviter, isConnected, user?.pubkey]);

  useEffect(() => {
    if (!inviter || !user?.pubkey || inviter.pubkey !== user.pubkey) return;
    closeInvite();
    showToast("That's your own invite link. Send it to a friend.", "info");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inviter, user?.pubkey]);

  const handleOpenGame: OpenGameHandler = (gameId, options) => {
    const request = ++openRequestRef.current;
    const threadRequest =
      options?.threadPostId !== undefined ? { postId: options.threadPostId } : undefined;
    const game = getUserGamesSnapshot().games.find((g) => g.gameId === gameId);
    const opponentPubkey =
      (gameSession?.gameId === gameId ? gameSession.opponentPubkey : undefined) ||
      (game &&
        (otherPlayer([game.playerOne, game.playerTwo], user?.pubkey) ||
          otherPlayer(game.players, user?.pubkey)));
    const open = (opponent: string) => {
      leavePractice();
      setGameSession({ gameId, opponentPubkey: opponent, mode: "people", threadRequest });
      setScreen("game");
    };
    if (opponentPubkey) {
      open(opponentPubkey);
      return;
    }
    // Not in your games list: it may be new, or between other people. What's
    // open stays open until that's known.
    const me = user?.pubkey;
    if (!me) return;
    const place = placeRef.current;
    showToast("Looking for that game…", "info");
    void findMyOpponent(gameId, me, options?.threadPostAuthor).then((found) => {
      const moved = openRequestRef.current !== request || placeRef.current !== place;
      if (moved || getCurrentUser()?.pubkey !== me) return;
      if (found.opponent) {
        hideToast();
        open(found.opponent);
        return;
      }
      const client = nostrClientById(getDefaultNostrClient());
      const post =
        options?.threadPostId &&
        noteLinkIn(client, {
          id: options.threadPostId,
          author: options.threadPostAuthor,
          relays: options.threadPostRelay ? [options.threadPostRelay] : undefined,
        });
      showToast(
        found.players ? "That's a game between other players." : "Couldn't find that game.",
        "info",
        post
          ? { label: "View post", onClick: () => window.open(post, "_blank", "noopener") }
          : undefined,
      );
    });
  };
  // Stable so the memoized GameView doesn't re-render when App does.
  const openGameRef = useRef(handleOpenGame);
  openGameRef.current = handleOpenGame;
  const handleOpenNextGame = useCallback((gameId: string) => {
    openGameRef.current(gameId);
    window.scrollTo(0, 0);
  }, []);

  const handleResumePractice = useCallback((session: PracticeSessionData) => {
    const current = getCurrentUser();
    if (!current?.pubkey) return;
    markPracticeInGame(current.pubkey, true);
    setGameSession({
      gameId: session.state.meta.gameId,
      opponentPubkey: session.state.meta.playerTwo,
      mode: "practice",
      practiceDifficulty: session.difficulty,
    });
    setScreen("game");
  }, []);

  // Shown from the lobby only, so no computer game is open.
  const handleResetComputerPlay = useCallback(() => {
    const current = getCurrentUser();
    if (!current?.pubkey) return;
    resetComputerWins();
    // A fresh game takes the place of any underway, so a synced copy of that
    // one doesn't come back.
    const fresh = createPracticeSession(current.pubkey, "easy");
    savePracticeSession(current.pubkey, { ...fresh, inGame: false });
  }, []);

  const handleStartPractice = useCallback((difficulty: PracticeDifficulty) => {
    const current = getCurrentUser();
    if (!current?.pubkey) return;
    // One Practice game at a time (another tab may have started one).
    const saved = loadPracticeSession(current.pubkey);
    // One nobody has played in gives way to a different opponent.
    if (
      saved?.state.meta.status === "active" &&
      !(isUntouchedSession(saved) && saved.difficulty !== difficulty)
    ) {
      handleResumePractice(saved);
      return;
    }
    const session = createPracticeSession(current.pubkey, difficulty);
    savePracticeSession(current.pubkey, session);
    playSound("gameStart");
    setGameSession({
      gameId: session.state.meta.gameId,
      opponentPubkey: session.state.meta.playerTwo,
      mode: "practice",
      practiceDifficulty: session.difficulty,
    });
    setScreen("game");
  }, [handleResumePractice]);

  // Stable so the memoized GameView doesn't re-render when App does.
  const handleBackToLobby = useCallback(() => {
    playSound("backToLobby");
    const current = getCurrentUser();
    if (current?.pubkey) {
      markPracticeInGame(current.pubkey, false);
    }
    setGameSession(null);
    setPrefillGameId(null); // Clear so we don't auto-rejoin
    setPrefillHintPubkey(null);
    window.history.replaceState({}, "", addressFor(null, window.location.href));
    setScreen("lobby");
  }, []);

  // Every zap (lobby, game, nudge) plays the animation through here, once.
  const handleZapSent = useCallback(() => {
    if (zapAnimationAllowed()) setShowZapAnimation(true);
  }, []);
  const handleZapAnimationComplete = useCallback(
    () => setShowZapAnimation(false),
    [],
  );

  const handleDisconnect = async () => {
    // Suspend active wallet SDK / BC session without erasing per-pubkey saved
    // credentials so logging back in automatically restores the wallet.
    try {
      await suspendWalletSession(user?.pubkey);
    } catch {
      // Best-effort cleanup
    }
    disconnect();
    clearGamestrCache();
    setGameSession(null);
    setScreen("login");
  };

  // Leaving an anonymous account deletes its only key, and disconnecting
  // removes a key this browser was holding, so ask first.
  const handleDisconnectClick = () => {
    if (isAnonymous) setAnonymousDialog("leave");
    else if (authMethod === "private-key") setConfirmDisconnect(true);
    else void handleDisconnect();
  };

  return (
    <div className={`app ${screen === "game" ? "game-mode" : ""}`}>
      {screen === "login" && (
        <LoginScreen
          onConnected={handleConnected}
          inviter={inviter}
          inviting={inviting}
          user={user}
          isConnecting={isConnecting}
          error={error}
          connect={connect}
          connectWithPrivateKey={connectWithPrivateKey}
          connectWithBunker={connectWithBunker}
          generateKeypair={generateKeypair}
          startNostrConnect={startNostrConnect}
          waitForNostrConnect={waitForNostrConnect}
          cancelNostrConnect={cancelNostrConnect}
          nip46Progress={nip46Progress}
          onOpenAbout={handleOpenAbout}
        />
      )}

      {screen === "lobby" && (
        <>
          <NavBar
            key={isAnonymous ? "anonymous" : "account"}
            user={user}
            onDisconnect={handleDisconnectClick}
            anonymousName={anonymousAccount?.name}
            onKeepAccount={handleKeepAccount}
            onBackUpKey={handleBackUpKey}
            onMoveKey={canMoveKey ? handleMoveKey : undefined}
            onOpenSupportZap={isAnonymous ? undefined : handleOpenCreatorZap}
            walletConnected={walletReady}
            walletBalance={walletState.balance}
            walletUsdbBalance={walletState.usdbBalanceFormatted}
            walletStableBalanceActive={walletState.stableBalanceActive}
            walletLoading={walletChecking}
            walletUnreachable={walletState.unreachable}
            walletType={walletType}
            walletName={walletState.extensionName}
            onOpenWalletSettings={isAnonymous ? undefined : handleOpenWalletSettings}
            onOpenProfileSettings={isAnonymous ? undefined : handleOpenProfileSettings}
            onOpenAbout={handleOpenAbout}
            onResetComputerPlay={
              isOwner && hasPrizesAndPractice ? handleResetComputerPlay : undefined
            }
            onOpenPrizeTiles={hasPrizesAndPractice ? handleOpenPrizeTiles : undefined}
            onOpenRules={handleOpenRules}
            onReportBug={handleReportBug}
            connectionMethod={authMethod}
            relayCount={relayCount}
            temporaryRelayCount={temporaryRelayCount}
            onOpenRelayList={handleOpenRelayList}
            onOpenGame={handleOpenGame}
          />
          <Lobby
            onGameStart={handleGameStart}
            onNewGame={(opponent) => askNewGame({ opponent })}
            onRematch={handleRematch}
            onStartPractice={hasPrizesAndPractice ? handleStartPractice : undefined}
            onResumePractice={hasPrizesAndPractice ? handleResumePractice : undefined}
            onToast={showToast}
            onZapSent={handleZapSent}
            onOpenWallet={isAnonymous ? undefined : handleOpenWalletSettings}
            onOpenZapAddress={isAnonymous ? undefined : handleOpenZapAddress}
            onKeepAccount={isAnonymous ? handleKeepAccount : undefined}
            walletChecking={walletChecking}
            prefillGameId={prefillGameId}
            prefillError={prefillError}
            onOpenPrizeTiles={hasPrizesAndPractice ? handleOpenPrizeTiles : undefined}
          />
        </>
      )}

      {/* Lobby only: in a game it would sit on the rack and controls. */}
      {screen === "lobby" && canAnnounce && user && (
        <ComposeFab pubkey={user.pubkey} onClick={() => setShowNoteComposer(true)} />
      )}

      {screen === "game" && gameSession && (
        <>
          <NavBar
            key={isAnonymous ? "anonymous" : "account"}
            user={user}
            onDisconnect={handleDisconnectClick}
            anonymousName={anonymousAccount?.name}
            onKeepAccount={handleKeepAccount}
            onBackUpKey={handleBackUpKey}
            onMoveKey={canMoveKey ? handleMoveKey : undefined}
            onBackToLobby={handleBackToLobby}
            onOpenSupportZap={isAnonymous ? undefined : handleOpenCreatorZap}
            compact
            walletConnected={walletReady}
            walletBalance={walletState.balance}
            walletUsdbBalance={walletState.usdbBalanceFormatted}
            walletStableBalanceActive={walletState.stableBalanceActive}
            walletLoading={walletChecking}
            walletUnreachable={walletState.unreachable}
            walletType={walletType}
            walletName={walletState.extensionName}
            onOpenWalletSettings={isAnonymous ? undefined : handleOpenWalletSettings}
            onOpenProfileSettings={isAnonymous ? undefined : handleOpenProfileSettings}
            onOpenAbout={handleOpenAbout}
            onOpenPrizeTiles={hasPrizesAndPractice ? handleOpenPrizeTiles : undefined}
            onOpenRules={handleOpenRules}
            onReportBug={handleReportBug}
            connectionMethod={authMethod}
            relayCount={relayCount}
            temporaryRelayCount={temporaryRelayCount}
            onOpenRelayList={handleOpenRelayList}
            onOpenGame={handleOpenGame}
          />
          <GameView
            key={gameSession.gameId}
            gameId={gameSession.gameId}
            opponentPubkey={gameSession.opponentPubkey}
            practiceDifficulty={
              gameSession.mode === "practice"
                ? gameSession.practiceDifficulty
                : undefined
            }
            onStartPractice={hasPrizesAndPractice ? handleStartPractice : undefined}
            onRematch={handleRematch}
            beforeShare={gameSession.mode === "practice" ? undefined : askAboutZapsOnce}
            threadRequest={gameSession.threadRequest}
            onOpenPrizeTiles={hasPrizesAndPractice ? handleOpenPrizeTiles : undefined}
            onToast={showToast}
            onOpenCreatorZap={isAnonymous ? undefined : handleOpenCreatorZap}
            onOpenWalletSettings={isAnonymous ? undefined : handleOpenWalletSettings}
            onOpenRelayList={handleOpenRelayList}
            onBackToLobby={handleBackToLobby}
            onOpenNextGame={handleOpenNextGame}
            onZapSent={handleZapSent}
          />
        </>
      )}

      {toastPresence.mounted && shownToast && (
        <AppToast
          // A new toast replaces the old one and animates in again.
          key={shownToast.id}
          message={shownToast.message}
          tone={shownToast.tone || "success"}
          action={shownToast.action}
          onAction={hideToast}
          closing={toastPresence.state === "closing"}
        />
      )}

      <ThreadQuestionModal />

      <Suspense fallback={null}>
        {showWalletSettings && (
          <WalletSettings
            startAtAddress={walletAtAddress}
            onClose={handleCloseWalletSettings}
            onToast={showToast}
          />
        )}

        {showProfileSettings && (
          <ProfileSettings
            onClose={handleCloseProfileSettings}
            onToast={showToast}
          />
        )}

        {showKeyBackup && user && (
          <KeyBackupModal
            pubkey={user.pubkey}
            signerName={getSignerDisplayLabel(authMethod)}
            onClose={() => setShowKeyBackup(false)}
          />
        )}

        {showMoveKey && canMoveKey && user && (
          <MoveKeyModal
            pubkey={user.pubkey}
            onMove={moveKeyToExtension}
            onMoved={() => {
              setShowMoveKey(false);
              showToast("You're signed in with your signer now.", "success");
            }}
            onBackUp={() => {
              setShowMoveKey(false);
              handleBackUpKey();
            }}
            onClose={() => setShowMoveKey(false)}
          />
        )}

        {confirmDisconnect && user && !isAnonymous && (
          <DisconnectModal
            onClose={() => setConfirmDisconnect(false)}
            onBackUp={() => {
              setConfirmDisconnect(false);
              handleBackUpKey();
            }}
            onDisconnect={() => {
              setConfirmDisconnect(false);
              void handleDisconnect();
            }}
          />
        )}

        {showNoteComposer && canAnnounce && user && (
          <NoteComposer
            key={user.pubkey}
            pubkey={user.pubkey}
            onClose={(kept) => {
              setShowNoteComposer(false);
              if (kept) showToast("Draft saved");
            }}
          />
        )}

        {anonymousAccount && anonymousDialog === "keep" && (
          <KeepAccountModal
            account={anonymousAccount}
            onClose={() => setAnonymousDialog(null)}
            onKept={(name) => {
              setAnonymousDialog(null);
              // The menu bar remounts and reads this until relays answer.
              if (user) user.profile = { name, displayName: name };
              showToast("This account is yours now.");
            }}
          />
        )}

        {anonymousAccount && anonymousDialog === "leave" && (
          <LeaveAnonymousModal
            account={anonymousAccount}
            onClose={() => setAnonymousDialog(null)}
            onKeep={handleKeepAccount}
            onLeave={async () => {
              setAnonymousDialog(null);
              await handleDisconnect();
              clearAnonymousAccount();
            }}
          />
        )}
      </Suspense>

      {zapsAsk && isConnected && user && !isAnonymous && screen !== "login" && (
        <TurnOnZapsModal
          pubkey={user.pubkey}
          step={zapsAsk.signUp ? "Step 3 of 3" : undefined}
          walletChecking={walletChecking}
          onClose={(address) => {
            if (!address && zapsAsk.signUp) remindAboutZaps(user.pubkey);
            setZapsAsk(null);
            zapsAsk.done?.();
          }}
        />
      )}

      {isConnected && user && (
        <InviteFriendModal
          open={inviting && !zapsAsk && screen === "lobby"}
          pubkey={user.pubkey}
          onClose={closeNewInvite}
        />
      )}

      {inviter && !zapsAsk && isConnected && user && user.pubkey !== inviter.pubkey && screen !== "login" && (
        <AcceptInviteModal
          inviter={inviter}
          hasGame={Boolean(inviteGameId)}
          starting={inviteStarting || inviteStartsItself}
          error={inviteError}
          onAccept={() => void handleAcceptInvite()}
          onClose={closeInvite}
        />
      )}

      {newGame && isConnected && user && screen !== "login" && (
        <NewGameModal
          game={newGame}
          starting={newGameStarting}
          error={newGameError}
          onStart={() => void handleStartNewGame()}
          onClose={() => setNewGame(null)}
        />
      )}

      {followPrompt.asking && !zapsAsk && (
        <FollowPlayerModal
          key={followPrompt.asking}
          pubkey={followPrompt.asking}
          madeHere={accountMadeHere}
          onClose={(followed) => {
            followPrompt.close();
            if (followed) showToast("Following");
          }}
        />
      )}

      <PrizeTilesModal open={showPrizeTiles && hasPrizesAndPractice} onClose={handleClosePrizeTiles} />
      <GameRulesModal open={showRules} onClose={handleCloseRules} />

      <AboutModal
        open={showAboutModal}
        tab={aboutTab}
        onTabChange={setAboutTab}
        walletConnected={
          walletReady || walletState.connected || bitcoinConnectConnected
        }
        onSendZap={handleZapCreator}
        onReportBug={handleReportBug}
        onClose={handleCloseAbout}
      />

      <BugReportModal
        open={reportingBug}
        pubkey={isConnected && !isAnonymous ? user?.pubkey : undefined}
        onClose={() => setReportingBug(false)}
        onSent={() => showToast("Report sent. Thank you!", "success")}
      />

      <RelayListModal
        open={showRelayListModal}
        pubkey={user?.pubkey}
        relays={relayUrls}
        connectedRelays={connectedRelayUrls}
        gameId={
          gameSession?.mode === "practice" ? undefined : gameSession?.gameId
        }
        opponentPubkey={gameSession?.opponentPubkey}
        onRebroadcast={rebroadcastGame}
        onToast={showToast}
        onClose={handleCloseRelayList}
      />

      {showZapAnimation && (
        <ZapAnimation onComplete={handleZapAnimationComplete} />
      )}
    </div>
  );
}

export default App;
