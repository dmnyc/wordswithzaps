/**
 * NIP-78 Settings Storage
 *
 * Syncs user preferences to Nostr relays using kind 30078 (addressable events).
 * Settings are synced across devices. They are not encrypted.
 */

import {
  createEvent,
  fetchEvents,
  getCurrentUser,
  getDiscoveryRelayUrls,
  getNDK,
} from "../nostr/client";
import { ENOUGH_ANSWERS } from "../nostr/relayAnswers";
import { signerConfirmed } from "../nostr/signerCheck";

const APP_IDENTIFIER = "wordswithzaps/settings";
const KIND_APP_DATA = 30078;

// Settings schema
export interface UserSettings {
  disableGameplayZaps: boolean;
  shareToNostrDefault: boolean;
  shareMethodDefault:
    | "public-thread"
    | "public"
    | "public-reply";
  saveShareSetting: boolean;
  zapNudgeDefaultAmount: number;
  balanceHidden: boolean;
  publishToLeaderboard: boolean;
  zapAnimation: boolean;
  /** Start posts with their image, and offer one for big moves (see getMoveCardsEnabled). */
  moveCards: boolean;
  /** Whether the Share & Zap screen opens after each move. */
  turnScreen: boolean;
  /** Where posts open: an id from NOSTR_CLIENTS. */
  nostrClient: string;
  dismissedGames: string[];
}

const DEFAULT_SETTINGS: UserSettings = {
  disableGameplayZaps: false,
  shareToNostrDefault: true,
  shareMethodDefault: "public-thread",
  saveShareSetting: true,
  zapNudgeDefaultAmount: 0,
  balanceHidden: false,
  publishToLeaderboard: true,
  zapAnimation: true,
  moveCards: true,
  turnScreen: true,
  nostrClient: "jumble",
  dismissedGames: [],
};

// Local cache
let cachedSettings: UserSettings | null = null;
let lastFetchTime = 0;
const CACHE_TTL_MS = 60000; // 1 minute

// Coalesced, serialized relay sync state so rapid setting changes (e.g. typing
// a custom zap amount or toggling multiple controls) never race or collide on
// the same NIP-01 addressable-event created_at second.
const RELAY_SYNC_DEBOUNCE_MS = 500;
let pendingUpdates: Partial<UserSettings> = {};
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight: Promise<void> | null = null;
let lastPublishedCreatedAt = 0;

const READ_TIMEOUT_MS = 8000;
const RETRY_MS = 30_000;

type RelayRead =
  | { state: "found"; settings: UserSettings }
  /** Relays answered: this account has no saved settings. */
  | { state: "none" }
  /** Too few answered to tell, so nothing may be written over what's there. */
  | { state: "unknown" };

async function readRelaySettings(pubkey: string): Promise<RelayRead> {
  try {
    let answered = 0;
    const events = await fetchEvents(
      { kinds: [KIND_APP_DATA], authors: [pubkey], "#d": [APP_IDENTIFIER] },
      {
        relayUrls: await getDiscoveryRelayUrls([pubkey]),
        timeoutMs: READ_TIMEOUT_MS,
        waitForAllRelays: true,
        graceAfterFirstAnswerMs: 2500,
        onAnswered: (urls) => (answered = urls.size),
      },
    );
    const latest = events.sort((a, b) => (b.created_at || 0) - (a.created_at || 0))[0];
    if (!latest) return { state: answered >= ENOUGH_ANSWERS ? "none" : "unknown" };

    // Track the latest timestamp we've seen so future publishes always sort newer.
    if (getCurrentUser()?.pubkey === pubkey) {
      lastPublishedCreatedAt = Math.max(lastPublishedCreatedAt, latest.created_at || 0);
    }
    const settings = JSON.parse(latest.content) as Partial<UserSettings>;
    // Merge with defaults to handle missing fields
    return { state: "found", settings: { ...DEFAULT_SETTINGS, ...settings } };
  } catch (error) {
    console.error("[NostrSettings] Failed to fetch settings:", error);
    return { state: "unknown" };
  }
}

/**
 * Fetch user settings from relays. Null when there are none or it can't tell.
 */
export async function fetchSettingsFromRelays(): Promise<UserSettings | null> {
  const pubkey = getCurrentUser()?.pubkey;
  if (!pubkey) return null;
  const read = await readRelaySettings(pubkey);
  return read.state === "found" ? read.settings : null;
}

/**
 * Save user settings to relays
 */
export async function saveSettingsToRelays(
  settings: UserSettings,
  /** Whose settings these are: not saved if the account changed meanwhile. */
  owner: string | undefined = getCurrentUser()?.pubkey,
): Promise<boolean> {
  const ndk = getNDK();
  const user = getCurrentUser();

  if (!ndk || !user?.pubkey || user.pubkey !== owner) {
    console.warn("[NostrSettings] Cannot save: not logged in");
    return false;
  }

  try {
    const event = createEvent(KIND_APP_DATA, JSON.stringify(settings), [
      ["d", APP_IDENTIFIER],
    ]);

    // Strictly monotonic created_at prevents NIP-01 same-second tiebreaking
    // from keeping an older value when two saves happen within the same second.
    const nowSec = Math.floor(Date.now() / 1000);
    const nextCreatedAt = Math.max(nowSec, lastPublishedCreatedAt + 1);
    event.created_at = nextCreatedAt;
    lastPublishedCreatedAt = nextCreatedAt;

    event.ndk = ndk;
    await event.sign();
    if (getCurrentUser()?.pubkey !== owner) return false;
    await event.publish();

    // Update cache
    if (getCurrentUser()?.pubkey === owner) {
      cachedSettings = settings;
      lastFetchTime = Date.now();
    }

    console.log("[NostrSettings] Settings saved to relays");
    return true;
  } catch (error) {
    console.error("[NostrSettings] Failed to save settings:", error);
    return false;
  }
}

/**
 * Get settings (from cache, relays, or defaults)
 */
export async function getSettings(): Promise<UserSettings> {
  // Return cached if fresh
  if (cachedSettings && Date.now() - lastFetchTime < CACHE_TTL_MS) {
    return cachedSettings;
  }

  // Try to fetch from relays
  const relaySettings = await fetchSettingsFromRelays();

  if (relaySettings) {
    cachedSettings = relaySettings;
    lastFetchTime = Date.now();
    return relaySettings;
  }

  // Fall back to defaults
  return DEFAULT_SETTINGS;
}

/**
 * Flush any debounced setting updates to relays sequentially.
 */
export async function flushPendingSettingsSync(): Promise<void> {
  if (syncTimer !== null) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }

  if (syncInFlight) {
    await syncInFlight;
    if (Object.keys(pendingUpdates).length === 0) {
      return;
    }
  }

  if (Object.keys(pendingUpdates).length === 0) {
    return;
  }

  const owner = getCurrentUser()?.pubkey;
  if (!owner) return;

  const run = async () => {
    while (Object.keys(pendingUpdates).length > 0) {
      const batch = pendingUpdates;
      pendingUpdates = {};

      let base = getLocalSettings();
      if (cachedSettings && Date.now() - lastFetchTime < CACHE_TTL_MS) {
        base = cachedSettings;
      } else {
        const read = await readRelaySettings(owner);
        // Signed out or switched: these changes were the other account's.
        if (getCurrentUser()?.pubkey !== owner) return;
        if (read.state === "unknown") {
          pendingUpdates = { ...batch, ...pendingUpdates };
          scheduleRelaySync(RETRY_MS);
          return;
        }
        if (read.state === "found") base = read.settings;
      }

      const updated: UserSettings = {
        ...base,
        ...batch,
        ...pendingUpdates,
      };
      // Consume any updates that arrived while awaiting fetchSettingsFromRelays.
      pendingUpdates = {};
      cachedSettings = updated;
      lastFetchTime = Date.now();

      await saveSettingsToRelays(updated, owner).catch((error) => {
        console.error("[NostrSettings] Background sync failed:", error);
      });
    }
  };

  syncInFlight = run().finally(() => {
    syncInFlight = null;
  });
  await syncInFlight;
}

function scheduleRelaySync(delayMs = RELAY_SYNC_DEBOUNCE_MS): void {
  if (syncTimer !== null) {
    clearTimeout(syncTimer);
  }
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void flushPendingSettingsSync();
  }, delayMs);
}

/**
 * Update a single setting and sync to relays (debounced & serialized)
 */
export async function updateSetting<K extends keyof UserSettings>(
  key: K,
  value: UserSettings[K],
): Promise<void> {
  pendingUpdates = { ...pendingUpdates, [key]: value };
  if (cachedSettings) {
    cachedSettings = { ...cachedSettings, [key]: value };
  }
  scheduleRelaySync();
}

/**
 * Sync local settings to relays (call on login)
 */
export async function syncSettingsOnLogin(): Promise<void> {
  const user = getCurrentUser();
  if (!user?.pubkey) return;
  const pubkey = user.pubkey;
  switchSettingsTo(pubkey);

  // First, try to fetch from relays
  const read = await readRelaySettings(pubkey);
  // Signed out or switched while the relays were answering.
  if (getCurrentUser()?.pubkey !== pubkey) return;

  if (read.state === "found") {
    const relaySettings = read.settings;
    // Merge dismissed games: union of local + relay so locally-dismissed
    // games aren't lost if the relay version is stale. Also preserve any
    // pending local updates made while login sync was in flight.
    const localSettings = getLocalSettings();
    const mergedDismissed = [
      ...new Set([
        ...(localSettings.dismissedGames || []),
        ...(relaySettings.dismissedGames || []),
      ]),
    ];
    const merged: UserSettings = {
      ...relaySettings,
      ...pendingUpdates,
      dismissedGames: mergedDismissed,
    };

    cachedSettings = merged;
    lastFetchTime = Date.now();

    updateLocalStorage(merged);
    console.log("[NostrSettings] Synced settings from relays");

    // Push merged dismissed list back to relays if it grew
    if (
      mergedDismissed.length > (relaySettings.dismissedGames || []).length &&
      (await signerConfirmed(pubkey))
    ) {
      saveSettingsToRelays(merged, pubkey).catch((error) => {
        console.error("[NostrSettings] Failed to push merged dismissed games:", error);
      });
    }
  } else if (read.state === "none" && (await signerConfirmed(pubkey))) {
    // No relay settings - push local settings to relays
    const localSettings = { ...getLocalSettings(), ...pendingUpdates };
    await saveSettingsToRelays(localSettings, pubkey);
    console.log("[NostrSettings] Pushed local settings to relays");
  }
}

const OWNER_KEY = "wwz_settings_owner";
const SET_ASIDE_PREFIX = "wwz_settings_";
const SETTING_KEYS = [
  "wordswithzaps_disable_gameplay_zaps",
  "wordswithzaps_share_to_nostr_default",
  "wordswithzaps_share_method_default",
  "wordswithzaps_save_share_setting",
  "wordswithzaps_zap_nudge_default_amount",
  "wordswithzaps_balance_hidden",
  "wordswithzaps_publish_leaderboard",
  "wordswithzaps_zap_animation",
  "wordswithzaps_move_cards",
  "wordswithzaps_turn_screen",
  "wordswithzaps_nostr_client",
  "wwz_dismissed_games",
];

let onReplaced = () => {};
/** Called when the settings changed under us: another account's, or another tab's. */
export function onSettingsReplaced(listener: () => void): void {
  onReplaced = listener;
}

// Changed in another tab. This tab's copy has to follow, or its next save would
// put the old value back.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (!event.key || !SETTING_KEYS.includes(event.key)) return;
    // That tab has another account's settings out; this one is about to reload.
    const pubkey = getCurrentUser()?.pubkey;
    if (pubkey && localStorage.getItem(OWNER_KEY) !== pubkey) return;
    if (cachedSettings) cachedSettings = { ...cachedSettings, ...getLocalSettings() };
    onReplaced();
  });
}

/**
 * Settings live under the same names whoever is signed in. When it's someone
 * else than last time, put the last account's aside and bring this one's back.
 */
function switchSettingsTo(pubkey: string): void {
  if (typeof window === "undefined") return;
  try {
    const owner = localStorage.getItem(OWNER_KEY);
    if (owner === pubkey) return;
    if (owner) {
      const theirs: Record<string, string> = {};
      for (const key of SETTING_KEYS) {
        const value = localStorage.getItem(key);
        if (value !== null) theirs[key] = value;
      }
      localStorage.setItem(SET_ASIDE_PREFIX + owner, JSON.stringify(theirs));
      const mine = JSON.parse(localStorage.getItem(SET_ASIDE_PREFIX + pubkey) ?? "{}") as Record<
        string,
        string
      >;
      for (const key of SETTING_KEYS) {
        if (typeof mine[key] === "string") localStorage.setItem(key, mine[key]);
        else localStorage.removeItem(key);
      }
    }
    localStorage.setItem(OWNER_KEY, pubkey);
    if (owner) onReplaced();
  } catch {
    // Ignore storage errors
  }
}

/**
 * Get current settings from local storage
 */
function getLocalSettings(): UserSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;

  try {
    return {
      disableGameplayZaps:
        localStorage.getItem("wordswithzaps_disable_gameplay_zaps") === "true",
      shareToNostrDefault:
        localStorage.getItem("wordswithzaps_share_to_nostr_default") !==
        "false",
      shareMethodDefault:
        (localStorage.getItem("wordswithzaps_share_method_default") as
          | "public-thread"
          | "public"
          | "public-reply") || "public-thread",
      saveShareSetting:
        localStorage.getItem("wordswithzaps_save_share_setting") !== "false",
      zapNudgeDefaultAmount:
        parseInt(
          localStorage.getItem("wordswithzaps_zap_nudge_default_amount") || "0",
          10,
        ) || 0,
      balanceHidden:
        localStorage.getItem("wordswithzaps_balance_hidden") === "true",
      publishToLeaderboard:
        localStorage.getItem("wordswithzaps_publish_leaderboard") !== "false",
      zapAnimation:
        localStorage.getItem("wordswithzaps_zap_animation") !== "false",
      moveCards: localStorage.getItem("wordswithzaps_move_cards") !== "false",
      turnScreen: localStorage.getItem("wordswithzaps_turn_screen") !== "false",
      nostrClient: localStorage.getItem("wordswithzaps_nostr_client") || "jumble",
      dismissedGames: (() => {
        try {
          const stored = localStorage.getItem("wwz_dismissed_games");
          return stored ? JSON.parse(stored) : [];
        } catch {
          return [];
        }
      })(),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/**
 * Update local storage from settings object
 */
function updateLocalStorage(settings: UserSettings): void {
  if (typeof window === "undefined") return;

  try {
    localStorage.setItem(
      "wordswithzaps_disable_gameplay_zaps",
      String(settings.disableGameplayZaps),
    );
    localStorage.setItem(
      "wordswithzaps_share_to_nostr_default",
      String(settings.shareToNostrDefault),
    );
    localStorage.setItem(
      "wordswithzaps_share_method_default",
      settings.shareMethodDefault,
    );
    localStorage.setItem(
      "wordswithzaps_save_share_setting",
      String(settings.saveShareSetting),
    );
    localStorage.setItem(
      "wordswithzaps_zap_nudge_default_amount",
      String(settings.zapNudgeDefaultAmount),
    );
    localStorage.setItem(
      "wordswithzaps_balance_hidden",
      String(settings.balanceHidden),
    );
    localStorage.setItem(
      "wordswithzaps_publish_leaderboard",
      String(settings.publishToLeaderboard),
    );
    localStorage.setItem(
      "wordswithzaps_zap_animation",
      String(settings.zapAnimation ?? true),
    );
    localStorage.setItem("wordswithzaps_move_cards", String(settings.moveCards ?? true));
    localStorage.setItem("wordswithzaps_turn_screen", String(settings.turnScreen ?? true));
    localStorage.setItem("wordswithzaps_nostr_client", settings.nostrClient || "jumble");
    localStorage.setItem(
      "wwz_dismissed_games",
      JSON.stringify(settings.dismissedGames || []),
    );
  } catch {
    // Ignore storage errors
  }
}

/**
 * Clear cached settings (call on logout)
 */
export function clearSettingsCache(): void {
  if (syncTimer !== null) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  pendingUpdates = {};
  cachedSettings = null;
  lastFetchTime = 0;
  lastPublishedCreatedAt = 0;
}

export default {
  fetchSettingsFromRelays,
  saveSettingsToRelays,
  getSettings,
  updateSetting,
  flushPendingSettingsSync,
  syncSettingsOnLogin,
  clearSettingsCache,
};
