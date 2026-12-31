import { beforeEach, describe, expect, it, vi } from "vitest";

const checkFollowing = vi.hoisted(() => vi.fn());
const fetchProfileContents = vi.hoisted(() => vi.fn());
vi.mock("../../src/nostr/listEdits", () => ({ checkFollowing }));
vi.mock("../../src/nostr/followProfiles", () => ({ fetchProfileContents, slimProfile: vi.fn() }));

import { shouldAskToFollow } from "../../src/nostr/followCheck";
import { setModeration } from "../../src/stores/moderationStore";
import { markAskedToFollow, wasAskedToFollow } from "../../src/utils/followAsked";

const ME = "a".repeat(64);
const THEM = "b".repeat(64);
const OTHER = "c".repeat(64);

beforeEach(() => {
  checkFollowing.mockReset().mockResolvedValue(false);
  fetchProfileContents.mockReset().mockResolvedValue(new Map([[THEM, '{"name":"Lisa"}']]));
  setModeration(ME, [], []);
});

describe("asking to follow the person you're playing", () => {
  it("asks only when you surely don't follow them", async () => {
    expect(await shouldAskToFollow(ME, THEM)).toBe(true);
    checkFollowing.mockResolvedValue(true);
    expect(await shouldAskToFollow(ME, THEM)).toBe(false);
    // The list couldn't be read.
    checkFollowing.mockResolvedValue(null);
    expect(await shouldAskToFollow(ME, THEM)).toBe(false);
    expect(await shouldAskToFollow(ME, ME)).toBe(false);
  });

  it("asks an account made here without needing its list", async () => {
    checkFollowing.mockResolvedValue(null);
    expect(await shouldAskToFollow(ME, THEM, { madeHere: true })).toBe(true);
    setModeration(ME, [], [THEM]);
    expect(await shouldAskToFollow(ME, THEM, { madeHere: true })).toBe(false);
  });

  it("never asks about someone muted or a generated account", async () => {
    setModeration(ME, [["p", THEM]], []);
    expect(await shouldAskToFollow(ME, THEM)).toBe(false);
    setModeration(ME, [], []);
    fetchProfileContents.mockResolvedValue(new Map([[THEM, '{"wwz_anonymous":true}']]));
    expect(await shouldAskToFollow(ME, THEM)).toBe(false);
  });

  it("remembers who was asked, for each account and person", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    });
    markAskedToFollow(ME, THEM);
    expect(wasAskedToFollow(ME, THEM)).toBe(true);
    expect(wasAskedToFollow(THEM, ME)).toBe(false);
    expect(wasAskedToFollow(ME, OTHER)).toBe(false);
    vi.unstubAllGlobals();
  });
});
