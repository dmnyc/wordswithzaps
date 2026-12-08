import { nip19 } from "nostr-tools";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_NOSTR_CLIENT_ID,
  NOSTR_CLIENTS,
  nostrClientById,
  noteLinkIn,
  profileLinkIn,
} from "../../src/utils/nostrClients";

const ID = "a".repeat(64);
const AUTHOR = "b".repeat(64);

describe("Nostr clients", () => {
  it("offers Jumble by default, and never njump", () => {
    expect(DEFAULT_NOSTR_CLIENT_ID).toBe("jumble");
    expect(nostrClientById(undefined).name).toBe("Jumble");
    expect(nostrClientById("njump").name).toBe("Jumble");
    expect(NOSTR_CLIENTS.some((c) => c.noteUrl("x").includes("njump"))).toBe(false);
  });

  it("links a note as an nevent with its relay and author", () => {
    const url = noteLinkIn(nostrClientById("primal"), {
      id: ID,
      relays: ["wss://relay.example"],
      author: AUTHOR,
    })!;
    expect(url.startsWith("https://primal.net/e/nevent1")).toBe(true);
    const decoded = nip19.decode(url.split("/").pop()!);
    expect(decoded).toMatchObject({
      type: "nevent",
      data: { id: ID, relays: ["wss://relay.example"], author: AUTHOR },
    });
  });

  it("drops an empty or malformed author instead of failing", () => {
    const url = noteLinkIn(nostrClientById("jumble"), { id: ID, author: "" })!;
    expect(url.startsWith("https://jumble.social/notes/nevent1")).toBe(true);
    expect(noteLinkIn(nostrClientById("jumble"), { id: "not-hex" })).toBeNull();
  });

  it("builds each client's note URL", () => {
    const urls = Object.fromEntries(NOSTR_CLIENTS.map((c) => [c.id, c.noteUrl("nevent1x")]));
    expect(urls).toEqual({
      jumble: "https://jumble.social/notes/nevent1x",
      primal: "https://primal.net/e/nevent1x",
      yakihonne: "https://yakihonne.com/note/nevent1x",
      coracle: "https://coracle.social/notes/nevent1x",
      iris: "https://iris.to/nevent1x",
      snort: "https://snort.social/e/nevent1x",
      nostrudel: "https://nostrudel.ninja/#/n/nevent1x",
    });
  });

  it("links a profile as an npub, and gives up on a bad pubkey", () => {
    const url = profileLinkIn(nostrClientById("primal"), AUTHOR)!;
    expect(url).toBe(`https://primal.net/p/${nip19.npubEncode(AUTHOR)}`);
    for (const c of NOSTR_CLIENTS) expect(c.profileUrl("npub1x")).toContain("npub1x");
    expect(profileLinkIn(nostrClientById("primal"), "nope")).toBeNull();
  });
});
