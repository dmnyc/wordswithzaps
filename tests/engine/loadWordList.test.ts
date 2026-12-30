import { afterEach, beforeEach, expect, it, vi } from "vitest";

const URL = "https://words.example/list.txt";
let online: (() => void)[] = [];

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  online = [];
  vi.stubGlobal("window", {
    addEventListener: (_type: string, fn: () => void) => online.push(fn),
    removeEventListener: (_type: string, fn: () => void) => {
      online = online.filter((f) => f !== fn);
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function load() {
  const { loadWordList } = await import("../../src/engine/loadWordList");
  const { getDictionary } = await import("../../src/engine/Dictionary");
  return { loadWordList, dictionary: getDictionary() };
}
const list = () => new Response("ZAP\nNOSTR\n");

it("asks once when it works, however often it's called", async () => {
  const fetch = vi.fn(async () => list());
  vi.stubGlobal("fetch", fetch);
  const { loadWordList, dictionary } = await load();
  await Promise.all([loadWordList(URL), loadWordList(URL)]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(dictionary.isValidWord("zap")).toBe(true);
});

it("tries again after longer and longer waits, never with a stand-in list", async () => {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  fetch.mockResolvedValueOnce(new Response("no", { status: 404 }));
  fetch.mockImplementation(async () => list());
  vi.stubGlobal("fetch", fetch);
  const { loadWordList, dictionary } = await load();
  const done = loadWordList(URL);
  await vi.advanceTimersByTimeAsync(1999);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0][1]?.cache).toBeUndefined();
  expect(fetch.mock.calls[1][1]?.cache).toBe("reload");
  await vi.advanceTimersByTimeAsync(3999);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(dictionary.isLoaded()).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await done;
  expect(dictionary.getWordCount()).toBe(2);
});

it("tries straight away when the connection comes back", async () => {
  const fetch = vi.fn<() => Promise<Response>>().mockRejectedValueOnce(new TypeError("offline"));
  fetch.mockImplementation(async () => list());
  vi.stubGlobal("fetch", fetch);
  const { loadWordList, dictionary } = await load();
  const done = loadWordList(URL);
  await vi.advanceTimersByTimeAsync(10);
  online.forEach((fn) => fn());
  await done;
  expect(dictionary.isLoaded()).toBe(true);
  expect(online).toEqual([]);
});

it("replaces another version's list in the background", async () => {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  fetch.mockResolvedValueOnce(new Response("ZAP\nOLD\nWORDS\n"));
  fetch.mockImplementation(async () => list());
  vi.stubGlobal("fetch", fetch);
  const { loadWordList, dictionary } = await load();
  await loadWordList(URL, 2);
  expect(dictionary.isValidWord("old")).toBe(true); // playable meanwhile
  await vi.advanceTimersByTimeAsync(5000);
  expect(fetch.mock.calls[1][1]?.cache).toBe("reload");
  expect(dictionary.isValidWord("nostr")).toBe(true);
  expect(dictionary.isValidWord("old")).toBe(false);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("stops asking when the server only has another version's list", async () => {
  const fetch = vi.fn(async () => list());
  vi.stubGlobal("fetch", fetch);
  const { loadWordList, dictionary } = await load();
  await loadWordList(URL, 3);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(dictionary.isValidWord("zap")).toBe(true);
});
