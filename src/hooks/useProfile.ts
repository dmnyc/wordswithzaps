import { useEffect, useState } from "react";
import { nip19 } from "nostr-tools";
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

export function shortNpub(pubkey: string): string {
  const npub = nip19.npubEncode(pubkey);
  return `${npub.slice(0, 14)}…${npub.slice(-6)}`;
}
