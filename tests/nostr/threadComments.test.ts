import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  user: "",
  events: [] as Record<string, unknown>[],
  answered: ["wss://one", "wss://two"],
  published: [] as { kind: number; tags: string[][] }[],
  looks: 0,
}));

type Filter = {
  ids?: string[];
  kinds?: number[];
  authors?: string[];
} & Record<string, string[] | undefined>;

vi.mock("../../src/nostr/client", () => ({
  createEvent: (kind: number, content: string, tags: string[][]) => ({ kind, content, tags }),
  fetchEvents: async (filter: Filter, opts?: { onAnswered?: (urls: Set<string>) => void }) => {
    if (opts?.onAnswered) h.looks += 1;
    opts?.onAnswered?.(new Set(h.answered));
    return h.events.filter((e) => {
      const tags = e.tags as string[][];
      return (
        (!filter.ids || filter.ids.includes(e.id as string)) &&
        (!filter.kinds || filter.kinds.includes(e.kind as number)) &&
        (!filter.authors || filter.authors.includes(e.pubkey as string)) &&
        ["#a", "#e", "#E", "#q"].every(
          (k) => !filter[k] || tags.some((t) => t[0] === k[1] && filter[k]!.includes(t[1])),
        )
      );
    });
  },
  publishEvent: async (ev: Record<string, unknown>) => {
    h.published.push(ev as { kind: number; tags: string[][] });
    ev.id = String(h.published.length).repeat(64);
    ev.pubkey = h.user;
    ev.created_at = 5000 + h.published.length;
    return new Set([{ url: "wss://one.example" }]);
  },
  fetchUserReadRelays: async () => [],
  fetchUserWriteRelays: async () => [],
  getDiscoveryRelayUrls: async () => [],
  getCurrentUser: () => ({ pubkey: h.user }),
}));

import {
  clearGameThreadCache,
  fetchGameThread,
  fetchGameThreadPosts,
  getCachedGameThread,
  getGameThreadAddress,
  publishShareMessage,
  publishThreadReply,
  resolveGameThreadFromEvents,
} from "../../src/nostr/share";
import {
  buildThreadReplyTags,
  isComment,
  isThreadPost,
  parentOf,
  rootOf,
  threadPostKind,
} from "../../src/nostr/threadReply";
import { buildRepostTags } from "../../src/nostr/threadEngagement";
import { classifyGameThreadPost, replyTagsOf } from "../../src/nostr/zapReceipts";
import {
  answerAboutThread,
  isAskingAboutThread,
  subscribeThreadQuestion,
} from "../../src/stores/threadQuestionStore";

const P1 = "a".repeat(64);
const P2 = "b".repeat(64);
const STRANGER = "c".repeat(64);
const id = (c: string) => c.repeat(64);
const CHALLENGE = id("d");
const MOVE = id("e");
const COMMENT = id("f");
const NESTED = id("7");
const WIN = id("8");
const context = { gameId: "g1", playerOne: P1, playerTwo: P2 };
const GAME = getGameThreadAddress("g1", P1);

/** A NIP-22 comment on the challenge, answering `parent`. */
const commentTags = (parent: string, author: string, kind = "1") => [
  ["E", CHALLENGE, "wss://relay.example", P1],
  ["K", "1"],
  ["P", P1],
  ["e", parent, "wss://relay.example", author],
  ["k", kind],
  ["p", author],
];
const event = (eventId: string, pubkey: string, created_at: number, tags: string[][], kind = 1) => ({
  id: eventId,
  pubkey,
  created_at,
  tags,
  kind,
  content: eventId.slice(0, 1),
});
const challenge = event(CHALLENGE, P1, 100, [["a", GAME], ["p", P2]]);
const move = event(MOVE, P2, 200, [["e", CHALLENGE, "", "root", P1], ["a", GAME], ["p", P1]]);
const comment = event(COMMENT, STRANGER, 300, commentTags(MOVE, P2), 1111);
const win = event(WIN, P1, 400, [["a", GAME], ["p", P2]]);

beforeEach(() => {
  h.user = P1;
  h.events = [];
  h.answered = ["wss://one", "wss://two"];
  h.published = [];
  h.looks = 0;

  clearGameThreadCache();
});

describe("reading comments (kind 1111)", () => {
  it("finds the root and the post answered", () => {
    expect(rootOf({ id: COMMENT, pubkey: STRANGER, tags: comment.tags })).toEqual({
      id: CHALLENGE,
      relay: "wss://relay.example",
      pubkey: P1,
    });
    expect(parentOf(comment.tags)).toEqual({ id: MOVE, pubkey: P2 });
  });

  it("tells the two kinds apart, and skips a comment that names no root", () => {
    expect(threadPostKind(comment.tags)).toBe(1111);
    expect(threadPostKind(move.tags)).toBe(1);
    expect(isComment(challenge.tags)).toBe(false);
    expect(isThreadPost({ kind: 1111, tags: [["e", CHALLENGE]] })).toBe(false);
    expect(isThreadPost({ kind: 7, tags: move.tags })).toBe(false);
  });

  it("shows them in the thread, nested ones too, in order of time", async () => {
    const nested = event(NESTED, P1, 350, commentTags(COMMENT, STRANGER, "1111"), 1111);
    h.events = [nested, comment, move, challenge];
    const { posts } = await fetchGameThreadPosts(context, null);
    expect(posts.map((p) => p.id)).toEqual([CHALLENGE, MOVE, COMMENT, NESTED]);
  });

  it("are never what the next kind 1 turn answers", async () => {
    const mine = event(NESTED, P2, 350, [...commentTags(MOVE, P2), ["a", GAME]], 1111);
    h.events = [challenge, move, mine];
    const thread = await fetchGameThread(context);
    expect(thread).toMatchObject({ rootEventId: CHALLENGE, lastEventId: MOVE, postCount: 3 });
    await fetchGameThreadPosts(context, thread);
    expect(getCachedGameThread("g1")?.lastEventId).toBe(MOVE);
  });

  it("are enough to find the thread when nothing else loads", () => {
    const thread = resolveGameThreadFromEvents([comment]);
    expect(thread).toMatchObject({
      rootEventId: CHALLENGE,
      rootAuthor: P1,
      lastEventId: CHALLENGE,
      lastAuthor: P1,
    });
  });

  it("reach the bell with the tags a reply needs", () => {
    const post = classifyGameThreadPost(comment.tags, COMMENT, STRANGER);
    expect(post).toMatchObject({ isGamePost: false, rootId: CHALLENGE });
    const kept = replyTagsOf(comment.tags);
    expect(rootOf({ id: COMMENT, pubkey: STRANGER, tags: kept }).id).toBe(CHALLENGE);
    expect(threadPostKind(kept)).toBe(1111);
  });
});

describe("answering a comment", () => {
  it("is a comment with the same root", async () => {
    h.events = [challenge, move];
    await fetchGameThread(context);
    await publishThreadReply({
      text: "Thanks!",
      parent: { id: COMMENT, pubkey: STRANGER, tags: comment.tags },
      gameId: "g1",
      gameAddress: GAME,
    });
    const sent = h.published[0];
    expect(sent.kind).toBe(1111);
    expect(sent.tags.slice(0, 5)).toEqual([
      ["E", CHALLENGE, "wss://relay.example", P1],
      ["K", "1"],
      ["P", P1],
      ["e", COMMENT, "", STRANGER],
      ["k", "1111"],
    ]);
    expect(sent.tags).toContainEqual(["p", STRANGER]);
    expect(sent.tags).toContainEqual(["p", P2]);
    // An `a` on a comment would be what it answers, so the game goes in `q`.
    expect(sent.tags.some((t) => t[0] === "a")).toBe(false);
    expect(sent.tags).toContainEqual(["q", GAME]);
    // The next turn still answers the last move.
    expect(getCachedGameThread("g1")).toMatchObject({ lastEventId: MOVE, postCount: 3 });
  });

  it("copies the root's address when it has one", () => {
    const tags = buildThreadReplyTags({
      parent: {
        id: COMMENT,
        pubkey: STRANGER,
        tags: [["A", "30023:x:y", "ws://bad"], ["K", "30023"], ["P", P1], ["k", "30023"]],
      },
    });
    expect(tags).toContainEqual(["A", "30023:x:y", ""]);
    expect(tags).toContainEqual(["K", "30023"]);
  });

  it("is reposted as a kind 16 that names its kind", () => {
    expect(buildRepostTags({ id: COMMENT, pubkey: P2, kind: 1111 })).toContainEqual(["k", "1111"]);
    expect(buildRepostTags({ id: MOVE, pubkey: P2 })).toContainEqual(["k", "1"]);
  });
});

describe("a winner's card posted on its own", () => {
  it("leaves the thread as it was", async () => {
    h.events = [challenge, move];
    const gameThread = await fetchGameThread(context);
    const { thread } = await publishShareMessage({
      text: "I won",
      shareMode: "public",
      recipientPubkey: P2,
      gameContext: context,
      gameThread,
    });
    expect(h.published[0].kind).toBe(1);
    expect(h.published[0].tags.some((t) => t[0] === "e")).toBe(false);
    expect(thread).toMatchObject({ rootEventId: CHALLENGE, lastEventId: MOVE, postCount: 3 });
  });

  it("shows with the replies under it, and isn't what a turn answers", async () => {
    const reply = event(NESTED, STRANGER, 500, [["e", WIN, "", "root", P1]]);
    const other = event(COMMENT, STRANGER, 510, [["E", WIN], ["K", "1"], ["e", WIN], ["k", "1"]], 1111);
    h.events = [challenge, move, win, reply, other];
    const { posts, thread } = await fetchGameThreadPosts(context, await fetchGameThread(context));
    expect(posts.map((p) => p.id)).toEqual([CHALLENGE, MOVE, WIN, NESTED, COMMENT]);
    expect(thread).toMatchObject({ rootEventId: CHALLENGE, lastEventId: MOVE });
  });

  it("isn't taken for the thread when a relay only has the card", async () => {
    h.events = [challenge, move, win];
    await fetchGameThread(context);
    h.events = [win];
    expect(await fetchGameThread(context)).toMatchObject({
      rootEventId: CHALLENGE,
      lastEventId: MOVE,
    });
  });
});

describe("posting when the thread couldn't be looked up", () => {
  const post = () =>
    publishShareMessage({
      text: "My move",
      shareMode: "public-thread",
      recipientPubkey: P2,
      gameContext: context,
    });
  const asked = () => vi.waitFor(() => expect(isAskingAboutThread()).toBe(true));

  it("doesn't ask when enough relays say there is none", async () => {
    const stop = subscribeThreadQuestion(() => {});
    await post();
    expect(h.published).toHaveLength(1);
    stop();
  });

  it("tries again, and answers the thread it then finds", async () => {
    const stop = subscribeThreadQuestion(() => {});
    h.answered = [];
    const sending = post();
    await asked();
    expect(h.published).toHaveLength(0);
    h.events = [challenge, move];
    answerAboutThread("retry");
    await sending;
    expect(h.looks).toBe(2);
    expect(h.published[0].tags).toContainEqual(["e", CHALLENGE, "", "root", P1]);
    stop();
  });

  it("starts a new thread when told to, and posts nothing when closed", async () => {
    const stop = subscribeThreadQuestion(() => {});
    h.answered = ["wss://one"];
    const closed = post();
    await asked();
    answerAboutThread("cancel");
    await expect(closed).rejects.toThrow("Nothing was posted");
    expect(h.published).toHaveLength(0);
    const sending = post();
    await asked();
    answerAboutThread("new");
    await sending;
    expect(h.published[0].tags.some((t) => t[0] === "e")).toBe(false);
    stop();
  });
});

describe("a game whose moves are comments", () => {
  const game = { ...context, comments: true };
  const eTags = (tags: string[][]) =>
    tags.filter((t) => /^[eEkK]$/.test(t[0])).map((t) => [t[0], t[1], ...(t[3] ? [t[3]] : [])]);
  /** Publish as one player, and let the relays have it. */
  const send = async (
    as: string,
    text: string,
    extra: Partial<Parameters<typeof publishShareMessage>[0]> = {},
  ) => {
    h.user = as;
    clearGameThreadCache();
    await publishShareMessage({
      text,
      shareMode: "public-thread",
      recipientPubkey: as === P1 ? P2 : P1,
      gameContext: game,
      ...extra,
    });
    const sent = h.published[h.published.length - 1] as unknown as Record<string, unknown> & {
      id: string;
      kind: number;
      tags: string[][];
    };
    h.events.push(sent);
    return sent;
  };

  it("starts with a kind 1, chains comments, and keeps nudges out of the chain", async () => {
    const first = await send(P1, "I challenge you");
    expect(first.kind).toBe(1);
    expect(first.tags).toContainEqual(["a", GAME]);

    const move2 = await send(P2, "Move 2");
    expect(move2.kind).toBe(1111);
    expect(eTags(move2.tags)).toEqual([
      ["E", first.id, P1],
      ["K", "1"],
      ["e", first.id, P1],
      ["k", "1"],
    ]);

    const move3 = await send(P1, "Move 3");
    expect(eTags(move3.tags)).toEqual([
      ["E", first.id, P1],
      ["K", "1"],
      ["e", move2.id, P2],
      ["k", "1111"],
    ]);

    const nudge = await send(P1, "Your turn!", { nudge: true });
    expect(nudge.kind).toBe(1);
    expect(eTags(nudge.tags)).toEqual([["e", first.id, "root"]]);
    expect(nudge.tags).toContainEqual(["p", P2]);

    const second = await send(P1, "Still your turn!", { nudge: true });
    expect(eTags(second.tags)).toEqual([["e", first.id, "root"]]);

    const move4 = await send(P2, "Move 4");
    expect(eTags(move4.tags)[2]).toEqual(["e", move3.id, P1]);

    const { posts, thread } = await fetchGameThreadPosts(game, null);
    expect(posts).toHaveLength(6);
    expect(thread).toMatchObject({ rootEventId: first.id, lastComment: { eventId: move4.id } });
    expect((await send(P1, "I won")).kind).toBe(1111);
    expect((await send(P1, "I won", { shareMode: "public" })).kind).toBe(1);
  });

  it("answers a comment that arrived after the thread was last read", async () => {
    const first = await send(P1, "I challenge you");
    const seen = await fetchGameThread(game);
    const move2 = await send(P2, "Move 2");
    const move3 = await send(P1, "Move 3", { gameThread: seen });
    expect(eTags(move3.tags)[0][1]).toBe(first.id);
    expect(eTags(move3.tags)[2][1]).toBe(move2.id);
  });

  it("carries on when only a move can be found, and from the latest that can", async () => {
    const first = await send(P1, "I challenge you");
    const move2 = await send(P2, "Move 2");
    await send(P1, "Move 3");
    h.events = [move2 as (typeof h.events)[number]];
    const move4 = await send(P2, "Move 4");
    expect(eTags(move4.tags)).toEqual([
      ["E", first.id, P1],
      ["K", "1"],
      ["e", move2.id, P2],
      ["k", "1111"],
    ]);
  });

  it("answers a nudge with a kind 1, and the first post with a comment", async () => {
    const first = await send(P1, "I challenge you");
    const nudge = await send(P1, "Your turn!", { nudge: true });
    const answer = async (parent: { id: string; tags: string[][] }) => {
      h.user = P2;
      await publishThreadReply({
        text: "Hi",
        parent: { id: parent.id, pubkey: P1, tags: parent.tags },
        gameId: "g1",
        gameAddress: GAME,
        comments: true,
      });
      return h.published[h.published.length - 1];
    };
    const toNudge = await answer(nudge);
    expect(toNudge.kind).toBe(1);
    expect(eTags(toNudge.tags)).toEqual([
      ["e", first.id, "root"],
      ["e", nudge.id, "reply"],
    ]);
    const toFirst = await answer(first);
    expect(toFirst.kind).toBe(1111);
    expect(getCachedGameThread("g1")?.lastComment?.author).toBe(P2);
  });

  it("names the game for the bell without a lookup", async () => {
    await send(P1, "I challenge you");
    const move2 = await send(P2, "Move 2");
    expect(classifyGameThreadPost(replyTagsOf(move2.tags), move2.id, P2)).toMatchObject({
      isGamePost: true,
      gameId: "g1",
      gameAddress: GAME,
    });
  });
});
