import { describe, expect, it } from "vitest";
import { inShownOrder, rackAfterTurn } from "../../src/utils/rackOrder";

const t = (s: string) => s.split("");

describe("rackAfterTurn", () => {
  it("keeps the player's order and puts new tiles on the right", () => {
    // Drawn as ABCDEFG, rearranged to GFEDCBA, then played B and F.
    expect(rackAfterTurn(t("ABCDEFG"), t("BF"), t("XY"), t("GEDCA"))).toEqual(t("GEDCAXY"));
  });

  it("puts a drawn tile on the right even when it matches one that was played", () => {
    expect(rackAfterTurn(t("ATCSEEE"), t("TS"), t("TX"), t("ACEEE"))).toEqual(t("ACEEETX"));
  });

  it("falls back to the drawn order when the kept tiles don't match", () => {
    expect(rackAfterTurn(t("ABCDEFG"), t("AB"), t("X"), t("GG"))).toEqual(t("CDEFGX"));
    expect(rackAfterTurn(["A", "BLANK", "A"], ["BLANK", "A"], [])).toEqual(["A"]);
  });
});

describe("inShownOrder", () => {
  it("keeps what's on screen and adds the rest on the right", () => {
    expect(inShownOrder(t("GFEDCBA"), t("ACDEGXY"))).toEqual(t("GEDCAXY"));
    expect(inShownOrder([], t("ABC"))).toEqual(t("ABC"));
    expect(inShownOrder(t("ABC"), [])).toEqual([]);
  });

  it("counts doubles", () => {
    expect(inShownOrder(t("EAEB"), t("AEXE"))).toEqual(t("EAEX"));
  });
});
