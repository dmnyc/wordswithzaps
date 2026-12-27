import { afterEach, describe, expect, it, vi } from "vitest";
import { SEARCHES_PER_MINUTE, searchGifs as proxy } from "../../api/_lib/gifs";
import { gifChips, gifFromItem, parseGifPage, searchGifs } from "../../src/composer/gifSearch";
import { getStagedImages, stageLinkedImage } from "../../src/composer/stagedImages";
import { imetaTag } from "../../src/nostr/moveCardPost";
import { uploadStagedImages } from "../../src/nostr/postImages";
import { latestWords } from "../../src/utils/moveHistory";

const item = {
  url: "https://image.nostr.build/a.gif",
  format: "gif",
  width: 480,
  height: 270,
  title: " Glowing ",
  previews: { w240: { animated: "https://image.nostr.build/thumb/a.gif" } },
};

afterEach(() => vi.unstubAllGlobals());

describe("GIF results", () => {
  it("keeps only what can be shown and posted", () => {
    expect(gifFromItem(item)).toMatchObject({ url: item.url, name: "Glowing", alt: "Glowing", mime: "image/gif" });
    const bad = [
      { url: "http://image.nostr.build/a.gif" },
      { url: "javascript:alert(1)" },
      { format: "mp4" },
      { width: 0 },
      { previews: {} },
    ];
    for (const change of bad) expect(gifFromItem({ ...item, ...change })).toBeNull();
    expect(gifFromItem(null)).toBeNull();
  });

  it("pages by every item sent, and stops at the end", () => {
    const body = { items: [item, { ...item, format: "mp4" }], offset: 24, count: 60 };
    expect(parseGifPage(body)).toMatchObject({ gifs: [{ url: item.url }], next: 26 });
    expect(parseGifPage({ ...body, count: 26 }).next).toBeNull();
    expect(parseGifPage({ ...body, offset: 198, count: 300 }).next).toBeNull();
    expect(parseGifPage("nope")).toEqual({ gifs: [], next: null });
  });

  it("offers the game's latest words first", () => {
    const move = (word: string, coords = ["1,1"]) => ({ player: "p", word, score: 1, coords });
    const words = latestWords([move("OLD"), move("ZAP, PI"), move("(PASS)", []), move("GLOW")]);
    expect(words).toEqual(["GLOW", "ZAP", "OLD"]);
    expect(gifChips(words).slice(0, 4)).toEqual(["glow", "zap", "old", "gg"]);
  });

  it("explains a failed search", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 429 }));
    await expect(searchGifs("x", 0, new AbortController().signal)).rejects.toThrow("Too many");
  });
});

it("a picked GIF is posted by its link, without an upload", async () => {
  stageLinkedImage("draft", gifFromItem(item)!);
  expect(getStagedImages("draft")[0].alt).toBe("Glowing");
  const [media] = await uploadStagedImages("draft");
  expect(imetaTag(media)).toEqual([
    "imeta",
    `url ${item.url}`,
    "m image/gif",
    "dim 480x270",
    "alt Glowing",
  ]);
});

describe("/api/gifs", () => {
  const ask = (query: string, headers: Record<string, string> = {}) =>
    new Request(`https://wwz.test/api/gifs${query}`, { headers });

  it("sends the key from the server, with safe search on", async () => {
    const upstream = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"items":[]}'));
    vi.stubGlobal("fetch", upstream);
    const res = await proxy(ask("?q=glow&offset=900&safe=0"), "secret");
    expect(res.status).toBe(200);
    const [url, init] = upstream.mock.calls[0];
    expect(url).toContain("q=glow&limit=24&offset=199&safe=1");
    expect(init.headers).toMatchObject({ Authorization: "Bearer secret" });
    expect(await res.text()).not.toContain("secret");
  });

  it("turns away other sites, empty searches and a missing key", async () => {
    vi.stubGlobal("fetch", vi.fn());
    expect((await proxy(ask("?q=a", { "sec-fetch-site": "cross-site" }), "k")).status).toBe(403);
    expect((await proxy(ask("?q=%20"), "k")).status).toBe(400);
    expect((await proxy(ask("?q=a"), undefined)).status).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("limits one visitor without stopping another, and never caches a failure", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"));
    const from = (ip: string) => proxy(ask("?q=a", { "x-real-ip": ip }), "k");
    for (let i = 0; i < SEARCHES_PER_MINUTE; i++) expect((await from("1.1.1.1")).status).toBe(200);
    const stopped = await from("1.1.1.1");
    expect(stopped.status).toBe(429);
    expect(stopped.headers.get("cache-control")).toBe("no-store");
    expect((await from("2.2.2.2")).status).toBe(200);
  });
});
