import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  check: vi.fn(),
  register: vi.fn(),
  refresh: vi.fn(),
  backup: vi.fn(),
  confirmed: false as boolean,
  update: vi.fn(),
  waiting: null as null | { named?: boolean },
  publish: vi.fn(),
}));
vi.mock("../../src/wallet/spark", () => ({
  checkLightningAddressAvailable: m.check,
  registerLightningAddress: m.register,
  refreshSparkLightningAddress: m.refresh,
}));
vi.mock("../../src/wallet/spark/backup", () => ({ backupSparkToNostr: m.backup }));
vi.mock("../../src/wallet/spark/storage", () => ({
  getBackupConfirmed: () => m.confirmed,
  setBackupConfirmed: (_: string, v: boolean) => (m.confirmed = v),
}));
vi.mock("../../src/nostr/newProfile", () => ({
  getNewProfile: () => m.waiting,
  publishNewProfile: m.publish,
}));
vi.mock("../../src/nostr/profileEdit", () => ({ updateProfileLightningAddress: m.update }));
vi.mock("../../src/nostr/profiles", () => ({ getCachedProfile: () => ({ name: "Lisa S" }) }));

import { remindAboutZaps, takeZapReminder, turnOnZaps } from "../../src/wallet/turnOnZaps";

const ME = "a".repeat(64);
const createWallet = vi.fn();
const run = (hasWallet = false) => turnOnZaps(ME, { hasWallet, createWallet, onStep: () => {} });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  m.confirmed = false;
  m.waiting = null;
  m.check.mockReset().mockResolvedValue(true);
  m.register.mockReset().mockImplementation(async (n: string) => `${n}@breez.tips`);
  m.refresh.mockReset().mockResolvedValue(null);
  m.backup.mockReset().mockResolvedValue(undefined);
  m.update.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());

it("goes from no wallet to an address on the profile", async () => {
  m.check.mockResolvedValueOnce(false);
  expect(await run()).toBe("lisaszaps@breez.tips");
  expect(createWallet).toHaveBeenCalledTimes(1);
  expect(m.confirmed).toBe(true);
  expect(m.update).toHaveBeenCalledWith("lisaszaps@breez.tips");
});

it("picks up where it stopped", async () => {
  m.update.mockRejectedValueOnce(new Error("offline"));
  await expect(run()).rejects.toThrow("offline");
  m.refresh.mockResolvedValue("lisas@breez.tips");
  expect(await run(true)).toBe("lisas@breez.tips");
  expect(createWallet).toHaveBeenCalledTimes(1);
  expect(m.backup).toHaveBeenCalledTimes(1);
  expect(m.register).toHaveBeenCalledTimes(1);
});

it("carries on without a backup, and leaves it marked as missing", async () => {
  m.backup.mockRejectedValue(new Error("offline"));
  await run();
  expect(m.confirmed).toBe(false);
  expect(m.update).toHaveBeenCalled();
});

it("won't publish an address before the player's name", async () => {
  m.waiting = {};
  m.publish.mockResolvedValue("unpublished");
  await expect(run()).rejects.toThrow("isn't published yet");
  expect(m.update).not.toHaveBeenCalled();
});

it("reminds once", () => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
  expect(takeZapReminder(ME)).toBe(false);
  remindAboutZaps(ME);
  expect(takeZapReminder(ME)).toBe(true);
  expect(takeZapReminder(ME)).toBe(false);
});
