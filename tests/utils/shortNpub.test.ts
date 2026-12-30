import { describe, expect, it } from "vitest";
import { npubEncode } from "nostr-tools/nip19";
import { shortNpub } from "../../src/utils/shortNpub";

describe("shortNpub", () => {
  it("shows the start and end of the npub, not the hex key", () => {
    const pubkey = "ab".repeat(32);
    const npub = npubEncode(pubkey);
    expect(shortNpub(pubkey)).toBe(`${npub.slice(0, 10)}…${npub.slice(-4)}`);
  });

  it("never shows a key it can't read", () => {
    expect(shortNpub("not a key")).toBe("Unknown player");
    expect(shortNpub("")).toBe("Unknown player");
  });
});
