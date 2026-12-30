import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("never saves a GG zap as the usual zap amount", () => {
  const source = readFileSync("src/components/GameOverModal.tsx", "utf8");
  expect(source).toContain("getZapNudgeDefaultAmount");
  expect(source).not.toContain("setZapNudgeDefaultAmount");
});
