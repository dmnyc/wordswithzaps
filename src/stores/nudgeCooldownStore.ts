/**
 * Per-opponent nudge cooldown store.
 *
 * After nudging a player, prevents nudging that same player again for 24 hours
 * across both the Lobby and GameView, persisted per logged-in pubkey.
 */

import { nudgesWithoutWaiting } from "../settings/previewRules";

export const NUDGE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

type Listener = () => void;
type CooldownMap = Record<string, number>;

const KEY_PREFIX = "wwz_nudge_cooldowns_v1_";
const listeners = new Set<Listener>();
let owner: string | null = null;
let state: CooldownMap = {};

function normalizeKey(pubkey: string | null | undefined): string {
  return (pubkey ?? "").trim().toLowerCase();
}

function pruneExpired(map: CooldownMap, nowMs: number): CooldownMap {
  const next: CooldownMap = {};
  for (const [key, ts] of Object.entries(map)) {
    if (typeof ts === "number" && Number.isFinite(ts) && nowMs - ts < NUDGE_COOLDOWN_MS) {
      next[key] = ts;
    }
  }
  return next;
}

function load(myPubkey: string | null | undefined, nowMs: number): CooldownMap {
  const key = normalizeKey(myPubkey);
  if (!key) return {};
  try {
    const raw = localStorage.getItem(KEY_PREFIX + key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return pruneExpired(parsed as CooldownMap, nowMs);
  } catch {
    return {};
  }
}

function save(myPubkey: string, next: CooldownMap, nowMs: number): void {
  const key = normalizeKey(myPubkey);
  if (!key) return;
  const pruned = pruneExpired(next, nowMs);
  owner = key;
  state = pruned;
  try {
    if (Object.keys(pruned).length === 0) {
      localStorage.removeItem(KEY_PREFIX + key);
    } else {
      localStorage.setItem(KEY_PREFIX + key, JSON.stringify(pruned));
    }
  } catch {
    /* ignore storage errors */
  }
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* ignore */
    }
  });
}

/** Snapshot of active nudge timestamps (opponentPubkey -> ms) for `myPubkey`. */
export function getNudgeCooldowns(
  myPubkey: string | null | undefined,
  nowMs: number = Date.now(),
): CooldownMap {
  const key = normalizeKey(myPubkey);
  if (key !== (owner ?? "")) {
    owner = key || null;
    state = load(key, nowMs);
  }
  return state;
}

export function subscribeToNudgeCooldowns(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Record that `myPubkey` just nudged `opponentPubkey`. */
export function recordUserNudge(
  myPubkey: string | null | undefined,
  opponentPubkey: string | null | undefined,
  nowMs: number = Date.now(),
): void {
  const me = normalizeKey(myPubkey);
  const opp = normalizeKey(opponentPubkey);
  if (!me || !opp) return;
  const current = getNudgeCooldowns(me, nowMs);
  save(me, { ...current, [opp]: nowMs }, nowMs);
}

/** Clear a recorded cooldown (e.g. if every delivery attempt failed). */
export function clearUserNudge(
  myPubkey: string | null | undefined,
  opponentPubkey: string | null | undefined,
  nowMs: number = Date.now(),
): void {
  const me = normalizeKey(myPubkey);
  const opp = normalizeKey(opponentPubkey);
  if (!me || !opp) return;
  const current = getNudgeCooldowns(me, nowMs);
  if (!(opp in current)) return;
  const next = { ...current };
  delete next[opp];
  save(me, next, nowMs);
}

/** Remaining cooldown in milliseconds (0 when the opponent can be nudged). */
export function getNudgeCooldownRemainingMs(
  myPubkey: string | null | undefined,
  opponentPubkey: string | null | undefined,
  nowMs: number = Date.now(),
  noWait: boolean = nudgesWithoutWaiting(),
): number {
  if (noWait) return 0;
  const me = normalizeKey(myPubkey);
  const opp = normalizeKey(opponentPubkey);
  if (!me || !opp) return 0;
  const nudgedAt = getNudgeCooldowns(me, nowMs)[opp];
  if (typeof nudgedAt !== "number") return 0;
  const remaining = NUDGE_COOLDOWN_MS - (nowMs - nudgedAt);
  return remaining > 0 ? remaining : 0;
}

export function isUserOnNudgeCooldown(
  myPubkey: string | null | undefined,
  opponentPubkey: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  return getNudgeCooldownRemainingMs(myPubkey, opponentPubkey, nowMs) > 0;
}

/** Format remaining cooldown time concisely (e.g. "23h 45m", "18h", "12m"). */
export function formatNudgeCooldown(
  remainingMs: number,
  options?: { compact?: boolean },
): string {
  if (remainingMs <= 0) return "now";
  const totalMinutes = Math.max(1, Math.ceil(remainingMs / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (options?.compact) {
    if (hours >= 1) return `${Math.ceil(totalMinutes / 60)}h`;
    return `${totalMinutes}m`;
  }

  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h`;
  return `${minutes}m`;
}
