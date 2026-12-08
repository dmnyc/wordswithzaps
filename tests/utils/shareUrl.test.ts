import { describe, expect, it } from "vitest";
import {
  PUBLIC_APP_ORIGIN,
  buildShareLink,
  gameIdOfLink,
  getShareOrigin,
  shortLinkLabel,
} from "../../src/utils/shareUrl";

const at = (origin: string) => {
  const u = new URL(origin);
  return { hostname: u.hostname, origin: u.origin };
};

describe("getShareOrigin", () => {
  it("keeps the production origin", () => {
    expect(getShareOrigin(at("https://wordswithzaps.top"))).toBe(
      "https://wordswithzaps.top",
    );
  });

  it("never exposes localhost, LAN, or preview hosts", () => {
    for (const origin of [
      "http://localhost:5191",
      "http://127.0.0.1:5173",
      "http://192.168.1.20:5191",
      "https://wordswithzaps-git-feature-x-the-daniels-projects.vercel.app",
    ]) {
      expect(getShareOrigin(at(origin))).toBe(PUBLIC_APP_ORIGIN);
    }
  });
});

describe("buildShareLink", () => {
  it("builds a public game link from localhost", () => {
    expect(
      buildShareLink({ gameId: "abc", p: "f".repeat(64) }, at("http://localhost:5191")),
    ).toBe(`https://wordswithzaps.top/?gameId=abc&p=${"f".repeat(64)}`);
  });

  it("skips empty params", () => {
    expect(buildShareLink({ gameId: "abc", p: "" }, at("http://localhost:5191"))).toBe(
      "https://wordswithzaps.top/?gameId=abc",
    );
    expect(buildShareLink({}, at("http://localhost:5191"))).toBe(
      "https://wordswithzaps.top/",
    );
  });
});

describe("links in notes", () => {
  const GAME = "6859c383-4126-4f67-a07e-58c1cb5e1984";

  it("finds the game in a Words With Zaps link, and nowhere else", () => {
    expect(gameIdOfLink(`https://www.wordswithzaps.top/?gameId=${GAME}&p=${"e".repeat(64)}`)).toBe(GAME);
    expect(gameIdOfLink(`https://wordswithzaps.top/?gameId=${GAME}`)).toBe(GAME);
    expect(gameIdOfLink("https://wordswithzaps.top/")).toBeNull();
    expect(gameIdOfLink(`https://evil.example/?gameId=${GAME}`)).toBeNull();
    expect(gameIdOfLink("not a url")).toBeNull();
  });

  it("shortens a link to its site and the start of its path", () => {
    expect(shortLinkLabel("https://www.example.com/")).toBe("example.com");
    expect(shortLinkLabel("https://example.com/a/b")).toBe("example.com/a/b");
    const long = shortLinkLabel("https://example.com/a/very/long/path/that/goes/on?x=1");
    expect(long.endsWith("…")).toBe(true);
    expect(long.length).toBe(36);
    expect(long.startsWith("example.com/a/very")).toBe(true);
  });
});

