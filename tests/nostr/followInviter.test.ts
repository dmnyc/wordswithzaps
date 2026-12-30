import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { generateSecretKey, getPublicKey } from "nostr-tools";
import { bytesToHex } from "@noble/hashes/utils";
import { DummyNostrRelay } from "../helpers/dummyRelay";

const { defaults } = vi.hoisted(() => ({ defaults: [] as string[] }));
vi.mock("../../src/types/nostr", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/types/nostr")>()),
  DEFAULT_RELAYS: defaults,
  METADATA_RELAYS: [],
}));

import { connectWithPrivateKey, disconnect, initializeNDK } from "../../src/nostr/client";
import { checkFollowing, setFollowing } from "../../src/nostr/listEdits";

const secret = generateSecretKey();
const me = getPublicKey(secret);
const FRIEND = "a".repeat(64);
const OTHER = "b".repeat(64);
const relay = new DummyNostrRelay();
const lists = () => relay.events.filter((e) => e.kind === 3 && e.pubkey === me);

beforeAll(async () => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
  defaults.push(await relay.start());
  await initializeNDK({ relays: [...defaults] });
  await connectWithPrivateKey(bytesToHex(secret));
});
afterAll(async () => {
  disconnect();
  await relay.close();
  vi.unstubAllGlobals();
});

it("follows from an account with no profile only when it was made here", async () => {
  // Nothing found: it could be a list these relays don't have.
  expect(await checkFollowing(FRIEND)).toBeNull();
  await expect(setFollowing(FRIEND, true)).rejects.toThrow("nothing was changed");
  expect(lists()).toEqual([]);

  expect(await setFollowing(FRIEND, true, { madeHere: true })).toBe(true);
  expect(lists()).toHaveLength(1);
  expect(await checkFollowing(FRIEND)).toBe(true);
  expect(await checkFollowing(OTHER)).toBe(false);

  // Already followed: nothing to publish.
  expect(await setFollowing(FRIEND, true, { madeHere: true })).toBe(false);
  expect(lists()).toHaveLength(1);
});
