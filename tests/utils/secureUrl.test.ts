import { describe, expect, it } from "vitest";
import { isAllowedRelayUrl, isPrivateHost, secureImageUrl } from "../../src/utils/secureUrl";

describe("isPrivateHost", () => {
  it.each(["localhost", "127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.5", "169.254.1.1", "100.100.1.1", "::1", "[fd00::1]", "fe80::1", "umbrel", "umbrel.local", "relay.lan", "abc.onion"])(
    "%s is private",
    (host) => expect(isPrivateHost(host)).toBe(true),
  );
  it.each(["relay.damus.io", "8.8.8.8", "172.32.0.1", "2606:4700::1"])("%s is public", (host) =>
    expect(isPrivateHost(host)).toBe(false),
  );
});

describe("isAllowedRelayUrl", () => {
  const prod = "www.wordswithzaps.top";
  it("allows public wss relays", () => {
    expect(isAllowedRelayUrl("wss://relay.damus.io", prod)).toBe(true);
    expect(isAllowedRelayUrl("wss://relay.example.com/inbox?x=1", prod)).toBe(true);
  });
  it("rejects plain ws and private relays in production", () => {
    expect(isAllowedRelayUrl("ws://relay.example.com", prod)).toBe(false);
    expect(isAllowedRelayUrl("ws://localhost:4869", prod)).toBe(false);
    expect(isAllowedRelayUrl("wss://192.168.1.10", prod)).toBe(false);
    expect(isAllowedRelayUrl("wss://umbrel.local", prod)).toBe(false);
  });
  it("allows local relays only when the app itself runs locally", () => {
    expect(isAllowedRelayUrl("ws://localhost:4869", "localhost")).toBe(true);
    expect(isAllowedRelayUrl("ws://relay.example.com", "localhost")).toBe(false);
  });
  it("rejects non-relay URLs", () => {
    expect(isAllowedRelayUrl("https://relay.damus.io", prod)).toBe(false);
    expect(isAllowedRelayUrl("not a url", prod)).toBe(false);
  });
});

describe("secureImageUrl", () => {
  it("upgrades http to https", () => {
    expect(secureImageUrl("http://example.com/a.png")).toBe("https://example.com/a.png");
    expect(secureImageUrl("http://example.com:80/a.png")).toBe("https://example.com/a.png");
  });
  it("keeps https, data and same-origin paths", () => {
    expect(secureImageUrl(" https://example.com/a.png ")).toBe("https://example.com/a.png");
    expect(secureImageUrl("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    expect(secureImageUrl("/assets/default-avatar.png")).toBe("/assets/default-avatar.png");
  });
  it("drops private hosts and other schemes", () => {
    expect(secureImageUrl("http://192.168.1.2/me.jpg")).toBeUndefined();
    expect(secureImageUrl("https://localhost/me.jpg")).toBeUndefined();
    expect(secureImageUrl("javascript:alert(1)")).toBeUndefined();
    expect(secureImageUrl("//evil.example/a.png")).toBeUndefined();
    expect(secureImageUrl("")).toBeUndefined();
    expect(secureImageUrl(42)).toBeUndefined();
  });
});
