import { useCallback, useEffect, useRef, useState } from "react";
import { markAskedToFollow, wasAskedToFollow } from "../utils/followAsked";

/** An answer later than this waits for the lobby, not to interrupt a move. */
const SOON_MS = 3000;

interface Question {
  me: string;
  them: string;
}

/**
 * When you open a game with someone you don't follow, asks you to follow them,
 * once per person. They get the same question about you on their side, so both
 * end up following each other. Says nothing when your follow list can't be read.
 */
export function useFollowPrompt({
  me,
  opponent,
  inviter,
  madeHere,
  inLobby,
  waitForLobby,
}: {
  /** Who is signed in; undefined for an anonymous player, who isn't asked. */
  me: string | undefined;
  /** The person across the open game; undefined in the lobby or against the computer. */
  opponent: string | undefined;
  /** Whose invite is on screen: looked up early, so the answer is there in time. */
  inviter: string | undefined;
  /** The account was just made here, so it follows nobody yet. */
  madeHere: boolean;
  inLobby: boolean;
  /** The game opens with something else on screen. */
  waitForLobby: boolean;
}) {
  const [waiting, setWaiting] = useState<(Question & { at: number; lobbyOnly: boolean }) | null>(null);
  const [asking, setAsking] = useState<Question | null>(null);
  const early = useRef<(Question & { madeHere: boolean; answer: Promise<boolean> }) | null>(null);
  const latest = useRef({ madeHere, waitForLobby });
  latest.current = { madeHere, waitForLobby };

  const look = useCallback((from: string, them: string): Promise<boolean> => {
    const { madeHere } = latest.current;
    const held = early.current;
    early.current = null;
    if (held && held.me === from && held.them === them && held.madeHere === madeHere) {
      return held.answer;
    }
    return import("../nostr/followCheck")
      .then(({ shouldAskToFollow }) => shouldAskToFollow(from, them, { madeHere }))
      .catch(() => false);
  }, []);

  useEffect(() => {
    if (!me || !inviter || me === inviter || wasAskedToFollow(me, inviter)) return;
    early.current = { me, them: inviter, madeHere, answer: look(me, inviter) };
  }, [me, inviter, madeHere, look]);

  useEffect(() => {
    if (!me || !opponent || me === opponent || wasAskedToFollow(me, opponent)) return;
    const opened = { me, them: opponent, at: Date.now(), lobbyOnly: latest.current.waitForLobby };
    void look(me, opponent).then((ask) => {
      if (ask) setWaiting(opened);
    });
  }, [me, opponent, look]);

  useEffect(() => {
    if (!waiting) return;
    if (waiting.me !== me) return setWaiting(null);
    const now =
      inLobby ||
      (opponent === waiting.them && !waiting.lobbyOnly && Date.now() - waiting.at <= SOON_MS);
    if (!now) return;
    setWaiting(null);
    // Another tab may have asked meanwhile.
    if (wasAskedToFollow(waiting.me, waiting.them)) return;
    markAskedToFollow(waiting.me, waiting.them);
    setAsking({ me: waiting.me, them: waiting.them });
  }, [waiting, me, opponent, inLobby]);

  const close = useCallback(() => setAsking(null), []);

  // Signed out or switched accounts: the question was for someone else.
  return { asking: asking && asking.me === me ? asking.them : null, close };
}
