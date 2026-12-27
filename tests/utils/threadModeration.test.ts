import { describe, expect, it } from "vitest";
import { collectMuteTags, emptyMuteSet } from "../../src/utils/mute";
import { postToAnswer, withoutMuted } from "../../src/utils/threadModeration";

const post = (id: string, pubkey: string, content = "I just played ZAP") => ({
  id,
  pubkey,
  content,
  tags: [["t", "wordswithzaps"]],
});
const posts = [
  post("1", "me"),
  post("2", "opponent"),
  post("3", "stranger", "claim your airdrop"),
  post("4", "friend", "good game"),
];
const shown = (tags: string[][]) =>
  withoutMuted(posts, collectMuteTags(tags, emptyMuteSet()), "me", new Set(["me", "opponent"]))
    .map((p) => p.id)
    .join("");

describe("muting in a game thread", () => {
  it("shows everything with nothing muted", () => {
    expect(shown([])).toBe("1234");
  });
  it("hides people you muted, even an opponent, but never you", () => {
    expect(shown([["p", "stranger"], ["p", "opponent"], ["p", "me"]])).toBe("14");
  });
  it("hides strangers' posts with a muted word", () => {
    expect(shown([["word", "airdrop"]])).toBe("124");
  });
  it("keeps the players' moves when a word or hashtag in them is muted", () => {
    expect(shown([["t", "wordswithzaps"], ["word", "zap"]])).toBe("12");
  });
});

describe("postToAnswer", () => {
  const note = (pubkey: string, content: string) => ({ id: content, pubkey, content, tags: [] });
  const stranger = (pubkey: string) => pubkey === "stranger";

  it("is the newest post, when someone else wrote it", () => {
    const question = note("stranger", "What is a whirl ?");
    expect(postToAnswer([note("me", "My move"), question], "me", stranger)).toBe(question);
    expect(postToAnswer([question, note("me", "My move")], "me", stranger)).toBeNull();
    expect(postToAnswer([], "me", stranger)).toBeNull();
  });

  it("is never a stranger's link", () => {
    const text = "Win big https://example.com/x";
    expect(postToAnswer([note("stranger", text)], "me", stranger)).toBeNull();
    expect(postToAnswer([note("friend", text)], "me", stranger)?.pubkey).toBe("friend");
  });
});
