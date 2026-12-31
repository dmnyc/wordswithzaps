import { getModeration } from "../stores/moderationStore";
import { fetchProfileContents } from "./followProfiles";
import { checkFollowing } from "./listEdits";
import { isAnonymousProfile } from "./players";

/**
 * Whether to ask `me` to follow the person they're playing: only when they
 * surely don't yet. Not someone they muted, nor a generated account, which may
 * never be back. `madeHere`: the account was just made in this app, so not
 * finding its list means there is none.
 */
export async function shouldAskToFollow(
  me: string,
  them: string,
  { madeHere = false }: { madeHere?: boolean } = {},
): Promise<boolean> {
  if (me === them) return false;
  const skip = () => {
    const { pubkey, follows, mute } = getModeration();
    return pubkey === me && (Boolean(follows?.has(them)) || mute.pubkeys.has(them));
  };
  if (skip()) return false;
  const [following, profiles] = await Promise.all([
    madeHere ? false : checkFollowing(them),
    fetchProfileContents([them]).catch(() => new Map<string, string>()),
  ]);
  // Followed or muted while the relays were answering.
  return following === false && !isAnonymousProfile(profiles.get(them) ?? "") && !skip();
}
