import { expect, it } from "vitest";
import { isBusy, startBusy, whileBusy } from "../../src/utils/busy";

it("is busy until everything under way is done", async () => {
  const stop = startBusy();
  await expect(whileBusy(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
  expect(isBusy()).toBe(true);
  stop();
  stop();
  expect(isBusy()).toBe(false);
});
