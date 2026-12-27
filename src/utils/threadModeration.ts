import type { NspamNote } from "../nostr/spam";
import { splitNoteContent } from "../utils/noteContent";
import { isMutedNotification, type MuteSet } from "./mute";

type ThreadPostLike = Pick<NspamNote, "id" | "pubkey" | "content" | "tags">;

/**
 * A game thread without what you've muted. Your own posts always show. The
 * other player's are hidden only if you muted that person: a muted word or
 * hashtag shouldn't make moves disappear.
 */
export function withoutMuted<T extends ThreadPostLike>(
  posts: T[],
  mute: MuteSet,
  myPubkey: string,
  players: ReadonlySet<string>,
): T[] {
  if (!mute.size) return posts;
  return posts.filter((post) => {
    if (post.pubkey === myPubkey) return true;
    if (players.has(post.pubkey)) return !mute.pubkeys.has(post.pubkey);
    return !isMutedNotification(mute, {
      fromPubkey: post.pubkey,
      content: post.content,
      tags: post.tags,
      eventId: post.id,
    });
  });
}

/**
 * The post the thread's reply box answers until you pick one: the newest, when
 * someone else wrote it. A stranger's post with a link in it is never picked,
 * as spam that the model misses usually has one.
 */
export function postToAnswer<T extends ThreadPostLike & { pending?: boolean }>(
  posts: T[],
  myPubkey: string,
  isStranger: (pubkey: string) => boolean,
): T | null {
  const newest = posts[posts.length - 1];
  if (!newest || newest.pending || newest.pubkey === myPubkey) return null;
  if (
    isStranger(newest.pubkey) &&
    splitNoteContent(newest.content).some((seg) => seg.type === "link")
  ) {
    return null;
  }
  return newest;
}
