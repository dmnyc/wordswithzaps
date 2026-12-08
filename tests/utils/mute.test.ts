import { describe, expect, it } from "vitest";
import {
  collectMuteTags,
  emptyMuteSet,
  isMutedNotification,
  mutedTermHit,
} from "../../src/utils/mute";
import type { Notification } from "../../src/stores/notificationStore";

const muteSet = (tags: unknown) => collectMuteTags(tags, emptyMuteSet());
const n = (over: Partial<Notification> = {}): Notification => ({
  id: "n1",
  type: "thread",
  fromPubkey: "author",
  createdAt: 1,
  read: false,
  content: "",
  tags: [],
  ...over,
});

describe("mute lists in the bell (after Sidecar)", () => {
  it("an empty list mutes nothing", () => {
    expect(isMutedNotification(muteSet([]), n({ content: "anything" }))).toBe(false);
  });

  it("mutes people, including their zaps", () => {
    const m = muteSet([["p", "author"]]);
    expect(isMutedNotification(m, n())).toBe(true);
    expect(isMutedNotification(m, n({ type: "zap", amount: 21 }))).toBe(true);
    expect(isMutedNotification(m, n({ fromPubkey: "someone" }))).toBe(false);
  });

  it("muted words match content case-insensitively, on word boundaries", () => {
    const m = muteSet([["word", "Crypto"]]);
    expect(isMutedNotification(m, n({ content: "Free CRYPTO here" }))).toBe(true);
    expect(isMutedNotification(m, n({ content: "cryptography class" }))).toBe(false);
    expect(mutedTermHit("a class act", "ass")).toBe(false);
  });

  it("a phrase or a symbol mutes as a plain substring", () => {
    expect(mutedTermHit("gm gm 🔥🔥", "🔥")).toBe(true);
    expect(mutedTermHit("say gm friends", "gm f")).toBe(true);
  });

  it("muted hashtags match the t tag and one typed in the text", () => {
    const m = muteSet([["t", "#Airdrop"]]);
    expect(isMutedNotification(m, n({ tags: [["t", "airdrop"]] }))).toBe(true);
    expect(isMutedNotification(m, n({ content: "claim #airdrop now" }))).toBe(true);
    expect(isMutedNotification(m, n({ content: "#airdrops are different" }))).toBe(false);
  });

  it("muted threads match the event, a reply to it, and a quote of it", () => {
    const m = muteSet([["e", "root"]]);
    expect(isMutedNotification(m, n({ eventId: "root" }))).toBe(true);
    expect(isMutedNotification(m, n({ tags: [["e", "root", "", "root"]] }))).toBe(true);
    expect(isMutedNotification(m, n({ tags: [["q", "root"]] }))).toBe(true);
    expect(isMutedNotification(m, n({ tags: [["e", "other"]] }))).toBe(false);
  });

  it("a muted word in a zap comment is caught", () => {
    const m = muteSet([["word", "scam"]]);
    expect(isMutedNotification(m, n({ type: "zap", content: "not a scam lol" }))).toBe(true);
  });

  it("a muted word matches the sender's display name too", () => {
    const m = muteSet([["word", "promo"]]);
    expect(isMutedNotification(m, n({ content: "gm" }), "Promo Bot")).toBe(true);
    expect(isMutedNotification(m, n({ content: "gm" }), "Promotional")).toBe(false);
  });

  it("counts entries and ignores malformed ones", () => {
    const m = muteSet([["p", "a"], ["t", "b"], ["word", "c"], ["e", "d"], ["p"], "junk", null]);
    expect(m.size).toBe(4);
    expect(muteSet("not an array").size).toBe(0);
  });
});
