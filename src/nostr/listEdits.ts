/**
 * Follow, unfollow, mute and unmute one person, as Sidecar does it: read your
 * newest list first, refuse when that read can't be trusted, change only the
 * one entry, and publish. Mutes are private (encrypted to yourself, with the
 * scheme the list already uses), and public entries are left as they are.
 * Changes run one at a time, so two quick taps can't publish a list that
 * lacks the first.
 */
import { DEFAULT_RELAYS } from "../types/nostr";
import {
  createEvent,
  fetchEvents,
  fetchUserRelays,
  getCurrentUser,
  getDiscoveryRelayUrls,
  mergeRelayUrls,
  publishEvent,
} from "./client";
import {
  decryptDirectMessage,
  decryptMessage,
  encryptDirectMessage,
  encryptMessage,
} from "./encryption";
import {
  applyFollowList,
  applyMuteList,
  heldListEntries,
} from "../stores/moderationStore";
import { nextCreatedAt, nextFollowTags, nextMuteLists, nextMuteReason, readLooksSafe } from "../utils/listEdits";

interface OwnList {
  tags: string[][];
  content: string;
  createdAt: number;
}

const HEX = /^[0-9a-f]{64}$/;

interface OwnRead {
  list: OwnList | null;
  /** The same read found your profile. */
  hasProfile: boolean;
  /** A relay you publish to answered (a default one if you've listed none). */
  ownRelayAnswered: boolean;
}

async function readOwnList(pubkey: string, kind: number): Promise<OwnRead> {
  const [discovery, { write }] = await Promise.all([
    getDiscoveryRelayUrls([pubkey]),
    fetchUserRelays(pubkey),
  ]);
  const own = mergeRelayUrls(write.length > 0 ? write : DEFAULT_RELAYS);
  const relayUrls = mergeRelayUrls(own, discovery);
  let answered = new Set<string>();
  const events = await fetchEvents(
    { kinds: [kind, 0], authors: [pubkey] },
    { relayUrls, timeoutMs: 8000, waitForAllRelays: true, graceAfterFirstAnswerMs: 2500, graceAfterRelays: own, onAnswered: (urls) => (answered = urls) },
  );
  const mine = events.filter((e) => e.pubkey === pubkey);
  const newest = mine
    .filter((e) => e.kind === kind)
    .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
  return {
    list: newest
      ? { tags: newest.tags.map((t) => [...t]), content: newest.content ?? "", createdAt: newest.created_at ?? 0 }
      : null,
    hasProfile: mine.some((e) => e.kind === 0),
    ownRelayAnswered: own.some((url) => answered.has(url)),
  };
}

function self(): string {
  const pubkey = getCurrentUser()?.pubkey;
  if (!pubkey) throw new Error("Sign in first.");
  return pubkey;
}

function checkTarget(me: string, target: string) {
  if (!HEX.test(target)) throw new Error("That isn't a valid account.");
  if (target === me) throw new Error("That's you.");
}

async function publishList(kind: number, tags: string[][], content: string, previous: OwnList | null) {
  const event = createEvent(kind, content, tags);
  event.created_at = nextCreatedAt(previous?.createdAt);
  const confirmed = await publishEvent(event);
  if (confirmed.size === 0) throw new Error("No relay accepted the change.");
  return event;
}

let queue: Promise<unknown> = Promise.resolve();
/** One change to a list at a time. */
export function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task);
  queue = run.catch(() => undefined);
  return run;
}

/** Whether you follow `target`, or null when your list can't be read. */
export async function checkFollowing(target: string): Promise<boolean | null> {
  const me = self();
  const { list, hasProfile, ownRelayAnswered } = await readOwnList(me, 3);
  if (list?.tags.some((t) => t[0] === "p" && t[1]?.toLowerCase() === target)) return true;
  const held = heldListEntries(me);
  const safe = readLooksSafe({
    hasProfile,
    ownRelayAnswered,
    found: !!list,
    entries: list?.tags.filter((t) => t[0] === "p").length ?? 0,
    createdAt: list?.createdAt,
    heldEntries: held.follows,
    heldAt: held.followsAt,
  });
  return safe ? false : null;
}

/**
 * Follow or unfollow `target`. Resolves to whether the list changed.
 * `madeHere`: the account was just made in this app, so finding neither a list
 * nor a profile means there are none, not that a relay is missing them.
 */
export function setFollowing(
  target: string,
  follow: boolean,
  { madeHere = false }: { madeHere?: boolean } = {},
): Promise<boolean> {
  return serialized(async () => {
    const me = self();
    checkTarget(me, target);
    const { list, ...read } = await readOwnList(me, 3);
    const entries = list?.tags.filter((t) => t[0] === "p").length ?? 0;
    const held = heldListEntries(me);
    if (
      !readLooksSafe({
        ...read,
        hasProfile: read.hasProfile || madeHere,
        found: !!list,
        entries,
        createdAt: list?.createdAt,
        heldEntries: held.follows,
        heldAt: held.followsAt,
      })
    ) {
      throw new Error("Couldn't read your follow list, so nothing was changed.");
    }
    const next = nextFollowTags(list?.tags ?? [], target, follow);
    const published = next.changed ? await publishList(3, next.tags, list?.content ?? "", list) : null;
    applyFollowList(me, next.tags, published?.created_at ?? list?.createdAt);
    return next.changed;
  });
}

type Scheme = "nip44" | "nip04";

async function readPrivate(me: string, content: string): Promise<{ tags: string[][]; scheme: Scheme }> {
  if (!content) return { tags: [], scheme: "nip44" };
  const order: Scheme[] = content.includes("?iv=") ? ["nip04", "nip44"] : ["nip44", "nip04"];
  for (const scheme of order) {
    try {
      const plain =
        scheme === "nip04" ? await decryptDirectMessage(me, content) : await decryptMessage(me, content);
      const parsed: unknown = JSON.parse(plain);
      if (Array.isArray(parsed)) {
        return {
          tags: parsed.filter((t): t is string[] => Array.isArray(t) && t.every((v) => typeof v === "string")),
          scheme,
        };
      }
    } catch {
      // try the other scheme
    }
  }
  // Writing back without the entries we couldn't read would delete them.
  throw new Error("Couldn't read your private mutes, so nothing was changed.");
}

// Your mute list, read for an edit: fails closed rather than lose entries.
async function readMuteList(me: string) {
  const { list, ...read } = await readOwnList(me, 10000);
  const hidden = await readPrivate(me, list?.content ?? "");
  const entries = (list?.tags.length ?? 0) + hidden.tags.length;
  const held = heldListEntries(me);
  if (
    !readLooksSafe({
      ...read,
      found: !!list,
      entries,
      createdAt: list?.createdAt,
      heldEntries: held.mutes,
      heldAt: held.mutesAt,
    })
  ) {
    throw new Error("Couldn't read your mute list, so nothing was changed.");
  }
  return { list, hidden };
}

function encryptPrivate(me: string, tags: string[][], scheme: Scheme): Promise<string> {
  const plaintext = JSON.stringify(tags);
  return scheme === "nip04" ? encryptDirectMessage(me, plaintext) : encryptMessage(me, plaintext);
}

/** Mute (privately) or unmute `target`. Resolves to whether the list changed. */
export function setMuted(target: string, mute: boolean): Promise<boolean> {
  return serialized(async () => {
    const me = self();
    checkTarget(me, target);
    const { list, hidden } = await readMuteList(me);
    const next = nextMuteLists(list?.tags ?? [], hidden.tags, target, mute);
    if (!next.changed) return false;
    const content = next.rewrite
      ? await encryptPrivate(me, next.privateTags, hidden.scheme)
      : (list?.content ?? "");
    const event = await publishList(10000, next.publicTags, content, list);
    applyMuteList(me, event.id, next.publicTags, next.privateTags, event.created_at);
    return true;
  });
}

/** Say why `target` is muted, in the encrypted part of the list. "" clears it. */
export function setMuteReason(target: string, reason: string): Promise<boolean> {
  return serialized(async () => {
    const me = self();
    checkTarget(me, target);
    const { list, hidden } = await readMuteList(me);
    const next = nextMuteReason(hidden.tags, target, reason);
    if (!next) throw new Error("Only a private mute can have a reason.");
    if (!next.changed) return false;
    const publicTags = list?.tags ?? [];
    const content = await encryptPrivate(me, next.privateTags, hidden.scheme);
    const event = await publishList(10000, publicTags, content, list);
    applyMuteList(me, event.id, publicTags, next.privateTags, event.created_at);
    return true;
  });
}
