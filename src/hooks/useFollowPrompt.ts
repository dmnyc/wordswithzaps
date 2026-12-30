import { useCallback, useEffect, useRef, useState } from "react";
import type { Inviter } from "../components/Invite";

/** An answer later than this waits for the lobby, not to interrupt a move. */
const SOON_MS = 3000;
const DECLINED_KEY = "wwz_follow_declined";
const MAX_DECLINED = 50;

function declined(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(DECLINED_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function decline(pair: string) {
  try {
    const rest = declined().filter((p) => p !== pair);
    localStorage.setItem(DECLINED_KEY, JSON.stringify([...rest, pair].slice(-MAX_DECLINED)));
  } catch {
    // storage blocked: a later link asks again
  }
}

const pairOf = (me: string, them: string) => `${me}:${them}`;

/**
 * After an invite's game opens, asks whoever joined to follow the person who
 * invited them, unless they do already. Says nothing when the follow list
 * can't be read, or once they've said "Not now" to this person.
 */
export function useFollowPrompt({
  me,
  inviter,
  madeHere,
  inLobby,
}: {
  /** Who is signed in; undefined for an anonymous player, who isn't asked. */
  me: string | undefined;
  inviter: Inviter | null;
  /** The account was just made here, so it follows nobody yet. */
  madeHere: boolean;
  inLobby: boolean;
}) {
  const [following, setFollowing] = useState<{ pair: string; yes: boolean | null } | null>(null);
  const [joined, setJoined] = useState<{ pair: string; inviter: Inviter; at: number } | null>(null);
  const [asking, setAsking] = useState<{ pair: string; inviter: Inviter } | null>(null);
  const checked = useRef("");

  // Looked up while the invite is on screen, so the answer is there in time.
  const them = inviter?.pubkey;
  useEffect(() => {
    if (!me || !them || me === them) return;
    const pair = pairOf(me, them);
    if (checked.current === pair) return;
    checked.current = pair;
    import("../nostr/listEdits")
      .then(({ checkFollowing }) => checkFollowing(them))
      .catch(() => null)
      .then((yes) => {
        if (checked.current === pair) setFollowing({ pair, yes });
      });
  }, [me, them]);

  /** Their game is open. */
  const gameOpened = useCallback(
    (from: Inviter) => {
      if (!me) return;
      const pair = pairOf(me, from.pubkey);
      if (!declined().includes(pair)) setJoined({ pair, inviter: from, at: Date.now() });
    },
    [me],
  );

  useEffect(() => {
    if (!joined) return;
    const yes = madeHere ? false : following?.pair === joined.pair ? following.yes : undefined;
    if (yes === undefined) return;
    if (yes !== false) return setJoined(null);
    if (!inLobby && Date.now() - joined.at > SOON_MS) return;
    setAsking(joined);
    setJoined(null);
  }, [joined, following, madeHere, inLobby]);

  const close = useCallback((followed: boolean) => {
    setAsking((current) => {
      if (current && !followed) decline(current.pair);
      return null;
    });
  }, []);

  // Signed out or switched accounts: the question was for someone else.
  const mine = asking && me && asking.pair === pairOf(me, asking.inviter.pubkey);
  return { asking: mine ? asking.inviter : null, gameOpened, close };
}
