import { describe, expect, it } from "vitest";
import { codeOfGame, gameOfCode, gameOfUrl, isGamePath, newGameId } from "../../src/utils/gameCode";

const UUID = "98194de1-a6d3-4002-b028-efa72df5c0e9";

describe("new game ids", () => {
  it("are 10 easy characters, and their own code", () => {
    const ids = Array.from({ length: 2000 }, newGameId);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-z]{10}$/);
      expect(id).not.toMatch(/[ilou]/);
      expect(codeOfGame(id)).toBe(id);
      expect(gameOfCode(id)).toBe(id);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("can be typed in capitals or with look-alike letters", () => {
    expect(gameOfCode("K7M2XQ9RTD")).toBe("k7m2xq9rtd");
    expect(gameOfCode("kOm2xqIrld")).toBe("k0m2xq1r1d");
  });
});

describe("codes for older games", () => {
  it("are 22 characters and lead back to the same game", () => {
    const uuids = [
      UUID,
      "00000000-0000-0000-0000-000000000000",
      "00000000-0000-4000-8000-000000000001",
      "ffffffff-ffff-ffff-ffff-ffffffffffff",
      ...Array.from({ length: 500 }, () => crypto.randomUUID()),
    ];
    for (const id of uuids) {
      const code = codeOfGame(id)!;
      expect(code).toHaveLength(22);
      expect(gameOfCode(code)).toBe(id);
    }
  });

  it("rejects anything else", () => {
    for (const bad of ["", "abc", "k7m2xq9rtu", "z".repeat(22), "0".repeat(22), "<script>12", "k7m2xq9rtd1"]) {
      expect(gameOfCode(bad), bad).toBeNull();
    }
    expect(codeOfGame("demo")).toBeNull();
  });
});

describe("gameOfUrl", () => {
  const at = (path: string) => gameOfUrl(new URL(path, "https://www.wordswithzaps.top"));

  it("reads short links and every older form", () => {
    expect(at("/g/k7m2xq9rtd")).toBe("k7m2xq9rtd");
    expect(at("/g/k7m2xq9rtd/")).toBe("k7m2xq9rtd");
    expect(at(`/g/${codeOfGame(UUID)}`)).toBe(UUID);
    expect(at(`/g/${UUID}`)).toBe(UUID);
    expect(at(`/?gameId=${UUID}&p=${"e".repeat(64)}`)).toBe(UUID);
    expect(at("/?gameId=k7m2xq9rtd")).toBe("k7m2xq9rtd");
  });

  it("finds nothing elsewhere", () => {
    for (const path of ["/", "/g/", "/g/nope", "/g/k7m2xq9rtd/x", "/x/k7m2xq9rtd", "/?gameId=<script>"]) {
      expect(at(path), path).toBeNull();
    }
    expect(isGamePath("/g/nope")).toBe(true);
    expect(isGamePath("/guide")).toBe(false);
  });
});
