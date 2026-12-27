import { describe, expect, it } from "vitest";
import { readPhrase } from "../../src/wallet/spark/phrase";

// The BIP-39 spec's own test phrases.
const TWELVE = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const TWENTY_FOUR = `${"abandon ".repeat(23)}art`;

describe("readPhrase", () => {
  it("takes 12 and 24 words", async () => {
    expect(await readPhrase(TWELVE)).toBe(TWELVE);
    expect(await readPhrase(TWENTY_FOUR)).toBe(TWENTY_FOUR);
  });

  it("cleans up capitals, line breaks, commas and numbering", async () => {
    const words = TWELVE.split(" ");
    expect(await readPhrase(`  Legal ${words.slice(1).join("\n")} `)).toBe(TWELVE);
    expect(await readPhrase(words.join(", "))).toBe(TWELVE);
    expect(await readPhrase(words.map((w, i) => `${i + 1}. ${w}`).join("\n"))).toBe(TWELVE);
    expect(await readPhrase(words.map((w, i) => `${i + 1}.${w}`).join(" "))).toBe(TWELVE);
    expect(await readPhrase(words.map((w, i) => `${i + 1} ${w}`).join(" "))).toBe(TWELVE);
  });

  it("says what's wrong", async () => {
    await expect(readPhrase("legal winner thank")).rejects.toThrow("This has 3.");
    await expect(readPhrase(TWELVE.replace("sausage", "sausge"))).rejects.toThrow('"sausge"');
    // Every word is real, but the order isn't.
    await expect(readPhrase(TWELVE.replace("legal winner", "winner legal"))).rejects.toThrow(
      "don't match up",
    );
  });

  it("never repeats a pasted key", async () => {
    const key = `nsec1${"q".repeat(58)}`;
    const error = await readPhrase(TWELVE.replace("sausage", key)).catch((e: Error) => e);
    expect((error as Error).message).not.toContain("nsec");
  });
});
