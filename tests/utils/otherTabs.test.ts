import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let paying = false;
vi.mock("../../src/wallet/walletManager", () => ({ isPaymentInFlight: () => paying }));
import { followAccount, setSignInIdle } from "../../src/utils/otherTabs";

const KEY = "wwz_last_pubkey";

describe("followAccount", () => {
  let saved: string | null;
  let mine: string | null;
  let emit: (key: string | null) => void;
  const reload = vi.fn();
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    paying = false;
    saved = mine = "alice";
    reload.mockReset();
    setSignInIdle(false);
    let listener: ((e: { key: string | null }) => void) | null = null;
    vi.stubGlobal("window", {
      addEventListener: (_: string, l: typeof listener) => (listener = l),
      removeEventListener: () => (listener = null),
    });
    vi.stubGlobal("localStorage", { getItem: () => saved });
    emit = (key) => listener?.({ key });
    stop = followAccount(() => mine, reload);
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const change = (to: string | null) => {
    saved = to;
    emit(KEY);
    vi.advanceTimersByTime(600);
  };

  it("follows a sign-out and a change of account", () => {
    change(null);
    expect(reload).toHaveBeenCalledTimes(1);
    change("bob");
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("stays put for the same account and for other keys", () => {
    change("alice");
    saved = null;
    emit("wwz_theme");
    vi.advanceTimersByTime(600);
    expect(reload).not.toHaveBeenCalled();
  });

  it("waits for a payment to finish", () => {
    paying = true;
    change(null);
    vi.advanceTimersByTime(5000);
    expect(reload).not.toHaveBeenCalled();
    paying = false;
    vi.advanceTimersByTime(600);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("follows a sign-in only when nothing is started here", () => {
    mine = null;
    change("alice");
    expect(reload).not.toHaveBeenCalled();
    setSignInIdle(true);
    change("alice");
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
