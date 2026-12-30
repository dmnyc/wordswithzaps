import { useEffect, useState } from "react";
import type { NostrProfile } from "../types/nostr";
import { fetchProfile, getCachedProfile } from "../nostr/profiles";

/** A profile from the cache, then from relays. */
export function useProfile(pubkey: string): NostrProfile | null {
  const [profile, setProfile] = useState(() => getCachedProfile(pubkey) ?? null);
  useEffect(() => {
    let live = true;
    fetchProfile(pubkey)
      .then((p) => {
        if (live && p) setProfile(p);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pubkey]);
  return profile;
}

export const nameOf = (p: NostrProfile | null | undefined) => p?.displayName || p?.name;

export { shortNpub } from "../utils/shortNpub";
