import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type Event } from "nostr-tools";
import { FakeNetwork } from "../helpers/fakeRelays";

const session = vi.hoisted(() => ({
  pubkey: "",
  sign: vi.fn<(event: unknown) => Promise<string>>(),
}));
vi.mock("../../src/nostr/client", async (original) => ({
  ...(await original<typeof import("../../src/nostr/client")>()),
  getCurrentUser: () => ({ pubkey: session.pubkey }),
  getNDK: () => ({ signer: { sign: session.sign } }),
}));

import { addHandleToProfile, handleIn, withHandle } from "../../src/nostr/handle";
import { setLazarusSocketFactory } from "../../src/nostr/lazarus/relays";
import { listSavedVersions } from "../../src/nostr/lazarus/savedVersions";

const key = generateSecretKey();
const me = getPublicKey(key);
const MINE = "wss://mine.example";
const HANDLE = "player@wordswithzaps.top";
const T = 1_700_000_000;
const FIELDS = {
  displayName: "Old Field",
  name: "player",
  username: "older field",
  about: "Line one\nLine two #zaps",
  lud16: "player@example.com",
  custom: { nested: [1, null, "é"] },
  bot: false,
};
const make = (kind: number, content: string, tags: string[][] = [], at = T) =>
  finalizeEvent({ kind, created_at: at, content, tags }, key);

let net: FakeNetwork;
let full = false;
function relays(profile: Event | null, answers = true) {
  net = new FakeNetwork();
  const list = make(10002, "", [["r", MINE]]);
  net.set(MINE, answers ? { events: [list, ...(profile ? [profile] : [])], publish: "accept" } : { mode: "refuse" });
  net.set("wss://nostr.mom", { events: [list, ...(profile ? [profile] : [])], publish: "accept" });
  setLazarusSocketFactory(net.factory);
}

beforeEach(() => {
  const store = new Map<string, string>();
  full = false;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new Error("full");
      store.set(k, v);
    },
    removeItem: (k: string) => void store.delete(k),
  });
  session.pubkey = me;
  session.sign.mockReset();
  session.sign.mockImplementation(
    async (event) => finalizeEvent(event as Parameters<typeof finalizeEvent>[0], key).sig,
  );
});
afterEach(() => {
  setLazarusSocketFactory();
  vi.unstubAllGlobals();
});

describe("a Words With Zaps handle", () => {
  it("is the name the site gives the key", () => {
    expect(handleIn({ names: { other: "b".repeat(64), player: me.toUpperCase() } }, me)).toBe(HANDLE);
    expect(handleIn({ names: { _: me } }, me)).toBeNull();
    expect(handleIn({}, me)).toBeNull();
  });

  it("changes nip05 and nothing else", () => {
    const after = JSON.parse(withHandle(JSON.stringify(FIELDS), HANDLE)!);
    expect(after).toEqual({ ...FIELDS, nip05: HANDLE });
    expect(Object.keys(after).slice(0, 7)).toEqual(Object.keys(FIELDS));
    for (const bad of ["", "not json", "[]", "null", '"text"']) expect(withHandle(bad, HANDLE)).toBeNull();
  });

  it("backs up the profile, then publishes it with every field and tag kept", async () => {
    const before = make(0, JSON.stringify({ ...FIELDS, nip05: "me@elsewhere.com" }), [["i", "github:me", "proof"]]);
    relays(before);
    await addHandleToProfile(me, HANDLE);
    const sent = net.published.find((p) => p.url === MINE)!.event;
    expect(verifyEvent(sent)).toBe(true);
    expect(JSON.parse(sent.content)).toEqual({ ...FIELDS, nip05: HANDLE });
    expect(sent.tags).toEqual(before.tags);
    expect(sent.created_at).toBeGreaterThan(before.created_at);
    expect(listSavedVersions(me, 0)[0]).toEqual(before);
  });

  it("signs nothing without the player's relays, a readable profile and a backup", async () => {
    const good = make(0, JSON.stringify(FIELDS));
    relays(good, false);
    await expect(addHandleToProfile(me, HANDLE)).rejects.toThrow("nothing was changed");
    relays(null);
    await expect(addHandleToProfile(me, HANDLE)).rejects.toThrow("don't have a profile");
    relays(make(0, "broken {"));
    await expect(addHandleToProfile(me, HANDLE)).rejects.toThrow("nothing was changed");
    relays(good);
    full = true;
    await expect(addHandleToProfile(me, HANDLE)).rejects.toThrow("backed up");
    expect(session.sign).not.toHaveBeenCalled();
  });
});
