import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { fetchProfile } from "../nostr/profiles";
import { loadRecentPlayers, pickSuggestions, type SuggestionReason } from "../nostr/players";
import { getModeration, subscribeToModeration } from "../stores/moderationStore";
import type { NostrProfile } from "../types/nostr";
import { useUserGames } from "./useUserGames";

/** People to play, once `active`. Past opponents come at once, players when they've loaded. */
export function useSuggestedOpponents(
  active: boolean,
  me: string | undefined,
): { profile: NostrProfile; reason: SuggestionReason }[] {
  const { games } = useUserGames();
  const { mute, follows } = useSyncExternalStore(subscribeToModeration, getModeration);
  const [players, setPlayers] = useState<NostrProfile[]>([]);
  const [profiles, setProfiles] = useState<Record<string, NostrProfile>>({});

  useEffect(() => {
    if (!active) return;
    let canceled = false;
    void loadRecentPlayers().then((list) => {
      if (!canceled) setPlayers(list);
    });
    return () => {
      canceled = true;
    };
  }, [active]);

  const picks = useMemo(
    () =>
      active && me
        ? pickSuggestions({ me, games, follows, muted: mute.pubkeys, players: players.map((p) => p.pubkey) })
        : [],
    [active, me, games, follows, mute, players],
  );

  // Players come with their names; past opponents may not.
  const missing = picks
    .filter(({ pubkey }) => !profiles[pubkey] && !players.some((p) => p.pubkey === pubkey))
    .map(({ pubkey }) => pubkey)
    .join(",");
  useEffect(() => {
    if (!missing) return;
    let canceled = false;
    for (const pubkey of missing.split(",")) {
      fetchProfile(pubkey)
        .then((p) => {
          if (p && !canceled) setProfiles((prev) => ({ ...prev, [pubkey]: p }));
        })
        .catch(() => {});
    }
    return () => {
      canceled = true;
    };
  }, [missing]);

  return picks.map(({ pubkey, reason }) => ({
    reason,
    profile: profiles[pubkey] ?? players.find((p) => p.pubkey === pubkey) ?? { pubkey },
  }));
}
