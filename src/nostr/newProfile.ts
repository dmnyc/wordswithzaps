/**
 * The first profile of an account made here. It's kept on this device until
 * it's published, picture included, so a bad connection at sign-up doesn't
 * leave a player with a blank profile.
 */
import type { NDKSigner } from "@nostr-dev-kit/ndk";
import { publishAvatar, type Avatar } from "../avatar/avatar";
import { getCurrentUser, getNDK, publishNewAccountProfile } from "./client";
import { updateProfile } from "./profileEdit";
import { cacheProfile, fetchProfileMetadata } from "./profiles";

export interface NewProfile {
  name: string;
  avatar: Avatar;
  relays: string[];
  /** The name is out and only the picture is missing. */
  named?: boolean;
}

export type NewProfileState = "done" | "no-picture" | "unpublished";

const PREFIX = "wwz_new_profile_";
/** At sign-up someone is waiting: a slow server doesn't get its full time. */
const UPLOAD_MS = 10_000;

export function getNewProfile(pubkey: string): NewProfile | null {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFIX + pubkey) ?? "null") as NewProfile | null;
    return saved?.name && saved.avatar ? saved : null;
  } catch {
    return null;
  }
}

export function saveNewProfile(pubkey: string, profile: NewProfile | null): void {
  try {
    if (profile) localStorage.setItem(PREFIX + pubkey, JSON.stringify(profile));
    else localStorage.removeItem(PREFIX + pubkey);
  } catch {
    // Storage blocked: it still gets this try.
  }
}

const running = new Map<string, Promise<NewProfileState>>();

/** Publish what's still missing. `signer`: at sign-up, before they're signed in. */
export function publishNewProfile(
  pubkey: string,
  { first, signer }: { first?: NewProfile; signer?: NDKSigner } = {},
): Promise<NewProfileState> {
  const already = running.get(pubkey);
  if (already) return already;
  if (first) saveNewProfile(pubkey, first);
  const run = publishMissing(pubkey, first, signer).finally(() => running.delete(pubkey));
  running.set(pubkey, run);
  return run;
}

async function publishMissing(
  pubkey: string,
  first: NewProfile | undefined,
  signer: NDKSigner | undefined,
): Promise<NewProfileState> {
  const pending = first ?? getNewProfile(pubkey);
  if (!pending) return "done";
  const signs = signer ?? (getCurrentUser()?.pubkey === pubkey ? getNDK().signer : undefined);
  if (!signs) return pending.named ? "no-picture" : "unpublished";

  if (!first) {
    // Saved some other way since, here or on another device: that one stays.
    const current = await fetchProfileMetadata(pubkey).catch(() => null);
    if (current && (current.picture || !pending.named)) {
      saveNewProfile(pubkey, null);
      return "done";
    }
  }

  const picture = await publishAvatar(pending.avatar, pending.name, {
    signer: signs,
    serverMs: UPLOAD_MS,
  }).catch((err) => {
    console.warn("[NewProfile] The picture didn't upload:", err);
    return undefined;
  });

  if (pending.named) {
    if (!picture) return "no-picture";
    try {
      await updateProfile({ picture });
    } catch (err) {
      console.warn("[NewProfile] The picture wasn't added:", err);
      return "no-picture";
    }
  } else {
    try {
      await publishNewAccountProfile(pending.name, {
        signer: signs,
        additionalRelays: pending.relays,
        fields: picture ? { picture } : {},
      });
    } catch (err) {
      console.warn("[NewProfile] The profile wasn't published:", err);
      return "unpublished";
    }
  }
  cacheProfile({ pubkey, name: pending.name, displayName: pending.name, picture });
  saveNewProfile(pubkey, picture ? null : { ...pending, named: true });
  return picture ? "done" : "no-picture";
}
