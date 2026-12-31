import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from "nostr-tools";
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

import { cacheProfile } from "../../src/nostr/profiles";
import {
  changedFields,
  readOwnProfile,
  updateProfile,
  updateProfileLightningAddress,
  withUpdates,
} from "../../src/nostr/profileEdit";
import { checkZapAddress } from "../../src/nostr/zapAddress";
import { getZapAddress } from "../../src/stores/zapAddressStore";
import { setLazarusSocketFactory } from "../../src/nostr/lazarus/relays";
import { listSavedVersions } from "../../src/nostr/lazarus/savedVersions";

const MINE = "wss://mine.example";
const OTHER = "wss://nostr.mom";
const T = 1_700_000_000;
const FIELDS = { name: "player", about: "Hi", picture: "https://x.example/a.png", bot: false, custom: { a: 1 } };

let key: Uint8Array;
let me: string;
let net: FakeNetwork;
const make = (kind: number, content: string, tags: string[][] = [], at = T) =>
  finalizeEvent({ kind, created_at: at, content, tags }, key);
const profile = (fields: object, at = T, tags: string[][] = []) => make(0, JSON.stringify(fields), tags, at);

function relays(mine: Event[] | "down", other: Event[] = []) {
  net = new FakeNetwork();
  const list = make(10002, "", [["r", MINE]]);
  net.set(MINE, mine === "down" ? { mode: "refuse" } : { events: [list, ...mine], publish: "accept" });
  net.set(OTHER, { events: [list, ...other], publish: "accept" });
  setLazarusSocketFactory(net.factory);
}
const sent = () => net.published.find((p) => p.url === MINE)?.event;

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  key = generateSecretKey();
  me = session.pubkey = getPublicKey(key);
  session.sign.mockReset();
  session.sign.mockImplementation(
    async (event) => finalizeEvent(event as Parameters<typeof finalizeEvent>[0], key).sig,
  );
});
afterEach(() => {
  setLazarusSocketFactory();
  vi.unstubAllGlobals();
});

describe("editing your profile", () => {
  it("changes only the edited field, keeps tags, and backs the old one up", async () => {
    const before = profile(FIELDS, T, [["i", "github:me", "proof"]]);
    relays([before]);
    await updateProfile({ about: " New bio " });
    expect(JSON.parse(sent()!.content)).toEqual({ ...FIELDS, about: "New bio" });
    expect(sent()!.tags).toEqual(before.tags);
    expect(listSavedVersions(me, 0)[0]).toEqual(before);
  });

  it("builds on the newest version, wherever it is", async () => {
    relays([profile({ name: "old" })], [profile({ ...FIELDS, name: "new" }, T + 50)]);
    await updateProfileLightningAddress("me@example.com");
    expect(JSON.parse(sent()!.content)).toEqual({ ...FIELDS, name: "new", lud16: "me@example.com" });
  });

  it("puts the edit on top of a change made while saving", async () => {
    relays([profile(FIELDS)]);
    const sockets = net.factory;
    let reads = 0;
    setLazarusSocketFactory((url) => {
      // The second time your relay is asked is the check right before signing.
      if (url === MINE && ++reads === 2) {
        net.relays.get(MINE)!.events!.push(profile({ ...FIELDS, website: "https://new.example" }, T + 9));
      }
      return sockets(url);
    });
    await updateProfile({ about: "Edited" });
    expect(JSON.parse(sent()!.content)).toEqual({ ...FIELDS, website: "https://new.example", about: "Edited" });
  });

  it("signs nothing when your relays are down, the profile is broken, or a known one is missing", async () => {
    relays("down", [profile(FIELDS)]);
    await expect(updateProfile({ about: "x" })).rejects.toThrow("nothing was changed");
    relays([make(0, "broken {")]);
    await expect(updateProfileLightningAddress("a@b.c")).rejects.toThrow("nothing was changed");
    relays([]);
    cacheProfile({ pubkey: me, name: "player" });
    await expect(readOwnProfile(me)).rejects.toThrow("Couldn't read your profile");
    await expect(updateProfileLightningAddress("a@b.c")).rejects.toThrow("nothing was changed");
    expect(session.sign).not.toHaveBeenCalled();
  });

  it("starts a profile for someone who really has none", async () => {
    relays([]);
    expect((await readOwnProfile(me)).fields).toBeNull();
    await updateProfile({ name: "first" });
    expect(JSON.parse(sent()!.content)).toEqual({ name: "first" });
  });

  it("doesn't wait out a relay that never answers", async () => {
    relays([profile(FIELDS)]);
    net.set("wss://nos.lol", { ...net.relays.get(OTHER), publish: "accept" });
    net.set(OTHER, { mode: "silent", publish: "silent" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const save = updateProfile({ about: "Quick" });
      // The relay list, the versions, then the check and publishing.
      await vi.advanceTimersByTimeAsync(9500);
      await save;
    } finally {
      vi.useRealTimers();
    }
    expect(JSON.parse(sent()!.content).about).toBe("Quick");
  });
});

describe("which fields a save sends", () => {
  const form = { name: "a", display_name: "A", about: "", picture: "", banner: "", nip05: "", website: "", lud16: "x@y.z" };
  it("sends only the ones that changed, and clears with an empty one", () => {
    expect(changedFields(form, form)).toEqual({});
    expect(changedFields(form, { ...form, lud16: "", about: "Hi" })).toEqual({ lud16: "", about: "Hi" });
    expect(withUpdates({ lud16: "x@y.z", n: 1 }, { lud16: "" })).toEqual({ n: 1 });
  });
  it("keeps the older spelling of the display name in step", () => {
    expect(withUpdates({ displayName: "Old" }, { display_name: "New" })).toEqual({ displayName: "New", display_name: "New" });
    expect(withUpdates({ displayName: "Old", display_name: "Old" }, { display_name: "" })).toEqual({});
  });
});

describe("knowing whether you can be zapped", () => {
  it("finds no address on the profile, then sees it published", async () => {
    relays([profile(FIELDS)]);
    await checkZapAddress(me);
    expect(getZapAddress(me)).toBeNull();
    await updateProfileLightningAddress("me@breez.tips");
    expect(getZapAddress(me)).toBe("me@breez.tips");
  });

  it("says nothing when the relays can't be read", async () => {
    relays("down");
    await checkZapAddress(me);
    expect(getZapAddress(me)).toBeUndefined();
  });
});
