import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BONUS_WORDS } from "../../src/engine/constants";
import { validateMove } from "../../src/engine/Board";
import { getDictionary, resetDictionary } from "../../src/engine/Dictionary";

const text = readFileSync("public/dictionaries/wwzwords1.txt", "utf8");
const words = text.trimEnd().split("\n");
const list = new Set(words);

describe("word list", () => {
  it("is uppercase, sorted and free of repeats", () => {
    expect(words.filter((word) => !/^[A-Z]{2,}$/.test(word))).toEqual([]);
    expect(list.size).toBe(words.length);
    expect(words).toEqual([...words].sort());
  });

  it("has every bonus word", () => {
    expect([...BONUS_WORDS].filter((word) => !list.has(word))).toEqual([]);
  });

  it.each(["MIC", "MICS", "QIS", "ZAS", "EMAIL", "PODCAST", "HODLED"])("has %s", (word) => {
    expect(list.has(word)).toBe(true);
  });

  it("leaves out proper nouns", () => {
    expect(["JEW", "JEWS", "MUSLIM", "HINDU"].filter((word) => list.has(word))).toEqual([]);
  });

  it("lets play continue around a word that was removed after it was played", () => {
    resetDictionary();
    getDictionary().loadFromText(text);
    const board = { "6,7": "J", "7,7": "E", "8,7": "W" };
    const down = [
      { x: 7, y: 6, letter: "M" },
      { x: 7, y: 8, letter: "T" },
    ];
    expect(validateMove(board, down)).toMatchObject({ valid: true, words: ["MET"] });
    expect(validateMove(board, [{ x: 9, y: 7, letter: "S" }]).valid).toBe(false);
    resetDictionary();
  });
});
