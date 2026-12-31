import { afterEach, describe, expect, it, vi } from "vitest";
import { exchangeRizfulCode } from "../../src/wallet/nwc/rizful";
import { parseNwcUri } from "../../src/wallet/nwc";

const NWC = `nostr+walletconnect://${"a".repeat(64)}?relay=wss%3A%2F%2Frelay.example&secret=${"b".repeat(64)}`;
const answer = (body: unknown, status = 200) => {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};
afterEach(() => vi.unstubAllGlobals());

describe("trading a Rizful code for a wallet", () => {
  it("sends the trimmed code and public key, without cookies", async () => {
    const sent = answer({ nwc_uri: NWC });
    expect(await exchangeRizfulCode("  CODE ", "me")).toBe(NWC);
    const init = sent.mock.calls[0][1];
    expect(init.credentials).toBe("omit");
    expect(JSON.parse(init.body as string)).toEqual({ secret_code: "CODE", nostr_public_key: "me" });
  });

  it("keeps the wallet's Lightning address with the connection", async () => {
    answer({ nwc_uri: NWC, lightning_address: "alice@rizful.com" });
    expect(parseNwcUri(await exchangeRizfulCode("C", "me"))?.lud16).toBe("alice@rizful.com");
    answer({ nwc_uri: NWC, lightning_address: "nonsense" });
    expect(await exchangeRizfulCode("C", "me")).toBe(NWC);
  });

  it("refuses anything that isn't an NWC connection", async () => {
    for (const nwc_uri of ["https://evil.example", "lnbc1", "", null, 4, "nostr+walletconnect://x"]) {
      answer({ nwc_uri });
      await expect(exchangeRizfulCode("C", "me")).rejects.toThrow(/didn't return a wallet/);
    }
    answer("<html>");
    await expect(exchangeRizfulCode("C", "me")).rejects.toThrow(/didn't return a wallet/);
  });

  it("says what went wrong in plain words", async () => {
    answer("no", 422);
    await expect(exchangeRizfulCode("C", "me")).rejects.toThrow(/didn't accept that code/);
    answer("no", 502);
    await expect(exchangeRizfulCode("C", "me")).rejects.toThrow(/isn't working/);
    vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
    await expect(exchangeRizfulCode("C", "me")).rejects.toThrow(/Couldn't reach Rizful/);
  });
});
