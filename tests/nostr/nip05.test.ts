import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PASSED_THROUGH, findFavicon, namesKey, parseNip05, verifyNip05, type Nip05Address } from "../../src/nostr/nip05";

const KEY = "ab".repeat(32);
const address = (text: string) => parseNip05(text) as Nip05Address;
const answer = (names: unknown) => ({ ok: true, json: async () => ({ names }) });

describe("parseNip05", () => {
  it("reads an address, hiding the domain's own name", () => {
    expect(parseNip05(" Ann.b@Example.com ")).toEqual({
      name: "Ann.b",
      domain: "example.com",
      label: "Ann.b@example.com",
    });
    expect(parseNip05("_@example.com")?.label).toBe("example.com");
    expect(parseNip05("example.com")).toMatchObject({ name: "_", label: "example.com" });
  });

  it("refuses anything that could reach another place, or a private network", () => {
    for (const bad of [undefined, "", "ann", "a@b@c.com", "a@evil.com/x", "a@evil.com:8080", "a@x.com?y", "a@localhost", "a@192.168.1.1", "a@nas.local"]) {
      expect(parseNip05(bad), String(bad)).toBeNull();
    }
  });
});

describe("namesKey", () => {
  it("needs the same name and the same key", () => {
    expect(namesKey({ names: { Ann: KEY.toUpperCase() } }, "ann", KEY)).toBe(true);
    expect(namesKey({ names: { bob: KEY } }, "ann", KEY)).toBe(false);
    expect(namesKey({ names: { ann: "c".repeat(64) } }, "ann", KEY)).toBe(false);
    for (const file of [null, "", {}, { names: null }, { names: { ann: 1 } }]) {
      expect(namesKey(file, "ann", KEY)).toBe(false);
    }
  });
});

describe("verifyNip05", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("asks the domain once, without following redirects", async () => {
    fetchMock.mockResolvedValue(answer({ ann: KEY }));
    expect(await verifyNip05(address("ann@one.com"), KEY)).toBe(true);
    expect(await verifyNip05(address("ann@one.com"), KEY)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://one.com/.well-known/nostr.json?name=ann",
      expect.objectContaining({ redirect: "error", credentials: "omit" }),
    );
  });

  it("says no when the address belongs to someone else", async () => {
    fetchMock.mockResolvedValue(answer({ ann: "c".repeat(64) }));
    expect(await verifyNip05(address("ann@two.com"), KEY)).toBe(false);
  });

  it("asks again after a site didn't answer", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(answer({ ann: KEY }));
    expect(await verifyNip05(address("ann@three.com"), KEY)).toBe(false);
    expect(await verifyNip05(address("ann@three.com"), KEY)).toBe(true);
  });

  it("asks through this site where browsers can't, and the server knows each one", async () => {
    fetchMock.mockResolvedValue(answer({ ann: KEY }));
    expect(await verifyNip05(address("ann@primal.net"), KEY)).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe("/nip05/primal.net?name=ann");
    const { rewrites } = JSON.parse(readFileSync("vercel.json", "utf8"));
    const nip05 = rewrites.filter((r: { source: string }) => r.source.startsWith("/nip05/"));
    expect(nip05).toEqual(
      PASSED_THROUGH.map((domain) => ({
        source: `/nip05/${domain}`,
        destination: `https://${domain}/.well-known/nostr.json`,
      })),
    );
  });

  it("reads the app's own addresses from this site", async () => {
    fetchMock.mockResolvedValue(answer({ ann: KEY }));
    expect(await verifyNip05(address("ann@wordswithzaps.top"), KEY)).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe("/.well-known/nostr.json");
  });
});

describe("findFavicon", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("takes the first icon that loads, and remembers it", async () => {
    const tried: string[] = [];
    vi.stubGlobal(
      "Image",
      class {
        onload = () => {};
        onerror = () => {};
        set src(src: string) {
          tried.push(src);
          queueMicrotask(() => (src.endsWith("a.com/favicon.svg") ? this.onload() : this.onerror()));
        }
      },
    );
    expect(await findFavicon("a.com")).toBe("https://a.com/favicon.svg");
    await findFavicon("a.com");
    expect(tried).toEqual(["https://a.com/favicon.ico", "https://a.com/favicon.svg"]);
    expect(await findFavicon("b.com")).toBeNull();
  });
});
