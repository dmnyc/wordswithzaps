import { expect, it, vi } from "vitest";
vi.mock("../../src/nostr/client", async (original) => ({
  ...(await original<typeof import("../../src/nostr/client")>()),
  getCurrentUser: () => null,
}));
import { isVouched } from "../../src/hooks/useNotifications";
import { opponentsOf } from "../../src/utils/zapKind";

const RITA = "b".repeat(64);
const note = { id: "1", type: "thread", fromPubkey: RITA, createdAt: 1, read: false } as const;

it("never checks someone you've played for spam, whoever started the game", () => {
  const opponents = opponentsOf("me", [{ opponentPubkey: RITA, players: ["me", RITA] }]);
  expect(isVouched(RITA, note, null, opponents)).toBe(true);
  expect(isVouched("c".repeat(64), note, null, opponents)).toBe(false);
});
