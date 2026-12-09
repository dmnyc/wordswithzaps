import { describe, expect, it } from "vitest";
import { buildTurnShareText } from "../../src/utils/turnShareText";

const LINK = "https://www.wordswithzaps.top/?gameId=1";
const NPUB = "npub1424242424242424242424242424242424242424242424242424qamrcaj";

describe("turn post text", () => {
  it("mentions the opponent by npub on a regular move", () => {
    expect(
      buildTurnShareText(
        { word: "ZAP", points: 34, isFirstMove: false, kind: "move" },
        { opponentNpub: NPUB, opponentLabel: "Tico", gameLink: LINK },
      ),
    ).toBe(`I just played ZAP for 34 points in #WordsWithZaps.\n\nIt's your turn, nostr:${NPUB}!\n\n${LINK}`);
  });

  it("challenges on the first move and says point for one point", () => {
    expect(
      buildTurnShareText(
        { word: "A", points: 1, isFirstMove: true, kind: "move" },
        { opponentLabel: "Tico", gameLink: LINK },
      ),
    ).toBe(
      `I'm challenging @Tico to play #WordsWithZaps.\n\nI just played A for 1 point.\n\nJoin or start a new game here:\n\n${LINK}`,
    );
  });

  it("covers passes and swaps", () => {
    expect(
      buildTurnShareText(
        { word: "", points: 0, isFirstMove: false, kind: "skip", skipReason: "swap" },
        { opponentNpub: NPUB, gameLink: LINK },
      ),
    ).toBe(`I just swapped tiles in #WordsWithZaps.\n\nOver to you, nostr:${NPUB}!\n\n${LINK}`);
    expect(
      buildTurnShareText(
        { word: "", points: 0, isFirstMove: true, kind: "skip", skipReason: "pass" },
        { gameLink: LINK },
      ),
    ).toContain("I passed, you move first!");
  });
});
