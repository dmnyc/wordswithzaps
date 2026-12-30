import { npubEncode } from "nostr-tools/nip19";
import { describe, expect, it } from "vitest";
import {
  inviteCodeFor,
  inviterInUrl,
  isInvitePath,
  isNewInvitePath,
  keyOfName,
  keyOfNpub,
} from "../../src/utils/invite";
import { addressFor, buildInviteLink } from "../../src/utils/shareUrl";
import { findOpenGameWith } from "../../src/utils/userGames";
import type { GameSummary } from "../../src/nostr/games";

const KEY = "ab".repeat(32);
const NPUB = npubEncode(KEY);
const at = (path: string) => new URL(path, "https://www.wordswithzaps.top");

describe("invite links", () => {
  it("uses a handle when there is one, or the npub", () => {
    expect(buildInviteLink(KEY, "theo@wordswithzaps.top")).toBe(
      "https://wordswithzaps.top/with/theo",
    );
    expect(buildInviteLink(KEY, null)).toBe(`https://wordswithzaps.top/with/${NPUB}`);
  });

  it("leads back to the player", () => {
    expect(keyOfNpub(inviterInUrl(at(`/with/${NPUB}/`))!)).toBe(KEY);
    expect(keyOfNpub(NPUB.toUpperCase())).toBe(KEY);
    const file = { names: { theo: KEY.toUpperCase(), odd: "nope" } };
    expect(keyOfName(file, inviteCodeFor(KEY, "theo@wordswithzaps.top"))).toBe(KEY);
    expect(keyOfName(file, "Theo")).toBe(KEY);
    expect(keyOfName(file, "odd")).toBeNull();
    expect(keyOfName(file, "toString")).toBeNull();
    expect(keyOfName(null, "theo")).toBeNull();
  });

  it("ignores other links and broken ones", () => {
    expect(inviterInUrl(at("/g/abc"))).toBeNull();
    expect(inviterInUrl(at("/with/"))).toBeNull();
    expect(inviterInUrl(at("/with/%E0%A4%A"))).toBeNull();
    expect(keyOfNpub(NPUB.slice(0, -1))).toBeNull();
    expect(isInvitePath("/with/")).toBe(true);
    expect(isInvitePath("/without")).toBe(false);
  });

  it("knows the page for making an invite from an invite", () => {
    expect(isNewInvitePath("/with")).toBe(true);
    expect(isNewInvitePath("/with/")).toBe(true);
    expect(isNewInvitePath("/with/theo")).toBe(false);
    expect(isNewInvitePath("/without")).toBe(false);
    expect(addressFor(null, at("/with").href)).toBe("https://www.wordswithzaps.top/");
  });

  it("leaves the address bar once the game or the lobby is open", () => {
    const href = at("/with/theo?look=2").href;
    expect(addressFor(null, href)).toBe("https://www.wordswithzaps.top/?look=2");
    expect(addressFor("0123456789", href)).toBe(
      "https://www.wordswithzaps.top/g/0123456789?look=2",
    );
  });
});

describe("findOpenGameWith", () => {
  const game = (gameId: string, over: Partial<GameSummary>) =>
    ({ gameId, players: ["me", KEY], updatedAt: 1, status: "active", ...over }) as GameSummary;

  it("finds the newest unfinished game with that player", () => {
    const games = [
      game("old", { updatedAt: 1 }),
      game("done", { updatedAt: 9, status: "completed" }),
      game("new", { updatedAt: 5 }),
      game("other", { updatedAt: 7, players: ["me", "someone"] }),
    ];
    expect(findOpenGameWith(games, KEY)?.gameId).toBe("new");
    expect(findOpenGameWith(games.slice(1, 2), KEY)).toBeUndefined();
  });
});
