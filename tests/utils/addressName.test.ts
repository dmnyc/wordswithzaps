import { describe, expect, it } from "vitest";
import { addressNameIdeas, toAddressName } from "../../src/utils/addressName";

describe("names for a Lightning address", () => {
  it("keeps plain letters and digits", () => {
    expect(toAddressName("The Daniël ⚡ 21")).toBe("thedaniel21");
    expect(toAddressName("x".repeat(40))).toHaveLength(24);
  });
  it("tries the player's own names first, then variations", () => {
    expect(addressNameIdeas(["Alice", "Alice B"], "Bold Otter")).toEqual([
      "alice", "aliceb", "alicezaps", "alice21", "alicewwz", "boldotter",
    ]);
  });
  it("skips names with nothing usable", () => {
    expect(addressNameIdeas([undefined, "⚡", "日本"], "Bold Otter")).toEqual(["boldotter"]);
    expect(addressNameIdeas([null, 5], "")).toEqual([]);
  });
});
