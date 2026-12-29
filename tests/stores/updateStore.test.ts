import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkUpdateNow,
  dismissUpdate,
  getReadyUpdate,
  isNewerVersion,
  nameFailedLoads,
  startUpdateChecks,
} from "../../src/stores/updateStore";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("isNewerVersion", () => {
  it.each([
    ["1.13.0+79", "1.13.0+78"],
    ["1.13.0+100", "1.13.0+99"],
    ["2.0.0", "1.13.0+78"],
    ["2.0.0+1", "2.0.0"],
  ])("%s is newer than %s", (live, current) => {
    expect(isNewerVersion(live, current)).toBe(true);
    expect(isNewerVersion(current, live)).toBe(false);
  });

  it("is false for the same version and for anything that isn't one", () => {
    expect(isNewerVersion("2.0.0", "2.0.0")).toBe(false);
    expect(isNewerVersion("2.0.0", "dev")).toBe(false);
    expect(isNewerVersion("<html>", "2.0.0")).toBe(false);
  });
});

describe("update checks", () => {
  const fetchMock = vi.fn();
  const page = { hidden: false, back: () => {} };
  let stop = () => {};

  beforeEach(() => {
    vi.useFakeTimers();
    page.hidden = false;
    vi.stubGlobal("document", {
      get hidden() {
        return page.hidden;
      },
      addEventListener: (_: string, run: () => void) => void (page.back = run),
      removeEventListener: () => {},
    });
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset().mockImplementation(async () => Response.json({ version: "2.0.0" }));
    stop = startUpdateChecks("1.13.0+78");
  });
  afterEach(() => {
    stop();
    dismissUpdate();
    // Past the quiet day, for the next test.
    vi.setSystemTime(Date.now() + 25 * HOUR);
    const now = Date.now();
    vi.useRealTimers();
    vi.useFakeTimers({ now });
    vi.unstubAllGlobals();
  });

  it("finds a newer version, but not right after loading", async () => {
    page.back();
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(getReadyUpdate()).toBe("2.0.0");
  });

  it("checks when you come back to the page, not while it's hidden", async () => {
    page.hidden = true;
    await vi.advanceTimersByTimeAsync(5 * HOUR);
    expect(fetchMock).not.toHaveBeenCalled();
    page.hidden = false;
    page.back();
    await vi.advanceTimersByTimeAsync(0);
    expect(getReadyUpdate()).toBe("2.0.0");
    page.back();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stays quiet for a day after it's dismissed", async () => {
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    dismissUpdate();
    expect(getReadyUpdate()).toBeNull();
    await vi.advanceTimersByTimeAsync(23 * HOUR);
    expect(getReadyUpdate()).toBeNull();
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(getReadyUpdate()).toBe("2.0.0");
  });

  it("says nothing when it's current, offline, or gets something else", async () => {
    fetchMock.mockImplementationOnce(async () => Response.json({ version: "1.13.0+78" }));
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fetchMock.mockImplementationOnce(async () => new Response("<html>"));
    await vi.advanceTimersByTimeAsync(90 * MINUTE);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(getReadyUpdate()).toBeNull();
  });

  it("checks at once when something didn't load, even after not now", async () => {
    dismissUpdate();
    expect(await checkUpdateNow("1.13.0+78")).toBe("2.0.0");
    expect(await checkUpdateNow("2.0.0")).toBeNull();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await checkUpdateNow("1.13.0+78")).toBeNull();
    expect(getReadyUpdate()).toBeNull();
  });
});

it("names a failed load in plain words", () => {
  const payload = new TypeError("Failed to fetch dynamically imported module: https://x/a-1.js");
  nameFailedLoads(Object.assign(new Event("vite:preloadError"), { payload }));
  expect(payload.message).toBe("That didn't load. Reload the page and try again.");
});
