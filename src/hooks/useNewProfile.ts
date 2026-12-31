import { useEffect, useRef } from "react";
import { getNewProfile, publishNewProfile } from "../nostr/newProfile";

const RETRY_MS = [15_000, 60_000, 5 * 60_000];

/** Keeps trying to publish a new account's profile, and says so once. */
export function useNewProfile(me: string | undefined, onTrouble: (message: string) => void) {
  const say = useRef(onTrouble);
  say.current = onTrouble;
  useEffect(() => {
    if (!me || !getNewProfile(me)) return;
    let timer: number | undefined;
    let stopped = false;
    const attempt = async (tries: number) => {
      const state = await publishNewProfile(me).catch(() => "unpublished" as const);
      if (stopped || state === "done") return;
      if (tries === 0) {
        say.current(
          state === "no-picture"
            ? "Your picture didn't upload. We'll keep trying."
            : "Your profile isn't published yet. We'll keep trying.",
        );
      }
      timer = window.setTimeout(
        () => void attempt(tries + 1),
        RETRY_MS[Math.min(tries, RETRY_MS.length - 1)],
      );
    };
    void attempt(0);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [me]);
}
