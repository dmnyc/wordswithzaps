import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { finalizeEvent, generateSecretKey } from "nostr-tools";
import {
  BRAINSTORM_HOUSE_OBSERVER,
  BRAINSTORM_SEARCH_RELAY,
  buildBrainstormSearchQuery,
  cleanSearchText,
  orderUnrankedProfiles,
  parseBrainstormProfileEvents,
  searchProfiles,
  searchProfilesRanked,
} from "../../src/nostr/profiles";

/** A kind 0 signed by a fresh key, the way a relay would hand it over. */
function signedProfile(content: Record<string, unknown>) {
  return finalizeEvent(
    { kind: 0, created_at: 1_700_000_000, tags: [], content: JSON.stringify(content) },
    generateSecretKey(),
  );
}

const SAMPLE_OBSERVER =
  "3f770d65d3a764a9c5cb503ae123e62ec7598ad035d836e2a810f3877a745b24";

const clientMocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn<() => { pubkey: string } | null>(() => null),
  fetchEvents: vi.fn(async () => []),
  getNDK: vi.fn(),
  createEvent: vi.fn(),
  publishEvent: vi.fn(),
}));

vi.mock("../../src/nostr/client", () => clientMocks);

describe("Brainstorm NIP-50 username search", () => {
  it("builds NIP-50 search queries with observer WoT or include:spam", () => {
    expect(buildBrainstormSearchQuery("   ")).toBe("");

    // Logged-in observer -> trust-ranked query without include:spam
    expect(
      buildBrainstormSearchQuery("  derek ", {
        observerPubkey: SAMPLE_OBSERVER.toUpperCase(),
      }),
    ).toBe(`derek observer:${SAMPLE_OBSERVER}`);

    // Logged-in observer + includeSpam -> keeps observer ranking and lifts floor
    expect(
      buildBrainstormSearchQuery("derek", {
        observerPubkey: SAMPLE_OBSERVER,
        includeSpam: true,
      }),
    ).toBe(`derek observer:${SAMPLE_OBSERVER} include:spam`);

    // Anonymous / invalid observer -> must pass include:spam
    expect(buildBrainstormSearchQuery("derek", { observerPubkey: null })).toBe(
      "derek include:spam",
    );
    expect(
      buildBrainstormSearchQuery("derek", { observerPubkey: "not-hex" }),
    ).toBe("derek include:spam");

    // Does not duplicate explicit directives already in query
    expect(
      buildBrainstormSearchQuery(`derek observer:${SAMPLE_OBSERVER}`, {
        observerPubkey: SAMPLE_OBSERVER,
      }),
    ).toBe(`derek observer:${SAMPLE_OBSERVER}`);
    expect(
      buildBrainstormSearchQuery("derek include:spam", {
        observerPubkey: null,
        includeSpam: true,
      }),
    ).toBe("derek include:spam");
  });

  it("parses, deduplicates, filters mostr.pub, and limits Brainstorm profile events in rank order", () => {
    const events = [
      {
        kind: 1,
        pubkey: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        content: JSON.stringify({ name: "not-kind-0" }),
      },
      {
        kind: 0,
        pubkey: "1111111111111111111111111111111111111111111111111111111111111111",
        content: JSON.stringify({
          name: "alice",
          display_name: "Alice",
          nip05: "alice@example.com",
        }),
      },
      {
        kind: 0,
        pubkey: "2222222222222222222222222222222222222222222222222222222222222222",
        content: JSON.stringify({
          name: "bridged",
          nip05: "bridged@mostr.pub",
        }),
      },
      {
        kind: 0,
        pubkey: "1111111111111111111111111111111111111111111111111111111111111111",
        content: JSON.stringify({ name: "alice-duplicate" }),
      },
      {
        kind: 0,
        pubkey: "3333333333333333333333333333333333333333333333333333333333333333",
        content: "not-json",
      },
      {
        kind: 0,
        pubkey: "4444444444444444444444444444444444444444444444444444444444444444",
        content: JSON.stringify({ name: "bob", displayName: "Bob" }),
      },
      {
        kind: 0,
        pubkey: "5555555555555555555555555555555555555555555555555555555555555555",
        content: JSON.stringify({ name: "charlie" }),
      },
    ];

    const profiles = parseBrainstormProfileEvents(events, 2);
    expect(profiles).toHaveLength(2);
    expect(profiles[0].pubkey).toBe(
      "1111111111111111111111111111111111111111111111111111111111111111",
    );
    expect(profiles[0].displayName).toBe("Alice");
    expect(profiles[1].pubkey).toBe(
      "4444444444444444444444444444444444444444444444444444444444444444",
    );
    expect(profiles[1].displayName).toBe("Bob");
  });

  it("orders unranked matches: exact name, then prefix, then the rest, NIP-05 breaking ties", () => {
    const ordered = orderUnrankedProfiles(
      [
        { pubkey: "a", name: "mykeith" },
        { pubkey: "b", name: "Keithy" },
        { pubkey: "c", name: "keith" },
        { pubkey: "d", displayName: "Keith", nip05: "k@example.com" },
      ],
      "keith",
    );
    expect(ordered.map((p) => p.pubkey)).toEqual(["d", "c", "b", "a"]);
  });

  describe("WebSocket integration", () => {
    const originalWebSocket = globalThis.WebSocket;
    let sentFrames: unknown[][] = [];
    let connectedUrls: string[] = [];
    let reqHandler: (
      ws: MockWebSocket,
      subId: string,
      filter: { kinds: number[]; limit: number; search: string },
    ) => void;

    class MockWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;

      readyState = MockWebSocket.CONNECTING;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;

      constructor(url: string) {
        connectedUrls.push(url);
        queueMicrotask(() => {
          this.readyState = MockWebSocket.OPEN;
          this.onopen?.();
          this.emit(["AUTH", "challenge-token"]);
        });
      }

      emit(frame: unknown[]) {
        this.onmessage?.({ data: JSON.stringify(frame) });
      }

      send(data: string) {
        const parsed = JSON.parse(data) as unknown[];
        sentFrames.push(parsed);
        if (parsed[0] === "REQ") {
          const subId = parsed[1] as string;
          const filter = parsed[2] as {
            kinds: number[];
            limit: number;
            search: string;
          };
          queueMicrotask(() => reqHandler(this, subId, filter));
        }
      }

      close() {
        this.readyState = MockWebSocket.CLOSED;
        this.onclose?.();
      }
    }

    beforeEach(() => {
      sentFrames = [];
      connectedUrls = [];
      clientMocks.getCurrentUser.mockReset();
      clientMocks.fetchEvents.mockReset();
      clientMocks.fetchEvents.mockResolvedValue([]);
      globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    });

    afterEach(() => {
      globalThis.WebSocket = originalWebSocket;
    });

    it("asks wss://search.brainstorm.world/ through the house observer, not the user's key", async () => {
      clientMocks.getCurrentUser.mockReturnValue({ pubkey: SAMPLE_OBSERVER });
      reqHandler = (ws, subId) => {
        ws.emit([
          "EVENT",
          subId,
          signedProfile({
            name: "derek",
            display_name: "Derek",
            nip05: "derek@example.com",
          }),
        ]);
        ws.emit(["EOSE", subId]);
      };

      const results = await searchProfilesRanked("derek", 10);

      expect(connectedUrls[0]).toBe(BRAINSTORM_SEARCH_RELAY);
      const reqFrame = sentFrames.find((f) => f[0] === "REQ");
      expect(reqFrame?.[2]).toEqual({
        kinds: [0],
        limit: 10,
        search: `derek observer:${BRAINSTORM_HOUSE_OBSERVER}`,
      });
      expect(JSON.stringify(sentFrames)).not.toContain(SAMPLE_OBSERVER);
      expect(sentFrames.some((f) => f[0] === "CLOSE")).toBe(true);
      expect(results.ranked).toBe(true);
      expect(results.profiles).toHaveLength(1);
      expect(results.profiles[0].name).toBe("derek");
      expect(results.profiles[0].displayName).toBe("Derek");
    });

    it("drops results that are not signed by the key they name", async () => {
      const good = signedProfile({ name: "derek" });
      const forged = { ...signedProfile({ name: "derek-real" }), pubkey: good.pubkey.replace(/^./, "0") };
      const unsigned = {
        kind: 0,
        pubkey: "1".repeat(64),
        content: JSON.stringify({ name: "derek-unsigned" }),
      };
      reqHandler = (ws, subId) => {
        for (const ev of [unsigned, forged, good]) ws.emit(["EVENT", subId, ev]);
        ws.emit(["EOSE", subId]);
      };

      const results = await searchProfiles("derek", 10);

      expect(results.map((p) => p.name)).toEqual(["derek"]);
    });

    it("strips search directives typed into the box", async () => {
      expect(cleanSearchText("keith include:spam -bot observer:abc")).toBe("keith");
      expect(cleanSearchText('  jack  "" ')).toBe("jack");
      expect(cleanSearchText("x".repeat(100))).toHaveLength(64);

      reqHandler = (ws, subId) => ws.emit(["EOSE", subId]);
      await searchProfiles("keith include:spam", 5);
      const first = sentFrames.find((f) => f[0] === "REQ")?.[2] as { search: string };
      expect(first.search).toBe(`keith observer:${BRAINSTORM_HOUSE_OBSERVER}`);
    });

    it("retries with include:spam when nothing ranks, and says the list is unranked", async () => {
      reqHandler = (ws, subId, filter) => {
        if (!filter.search.includes("include:spam")) {
          ws.emit(["EOSE", subId]);
          return;
        }
        ws.emit(["EVENT", subId, signedProfile({ name: "newfriend-fan" })]);
        ws.emit(["EVENT", subId, signedProfile({ name: "NewFriend", nip05: "nf@example.com" })]);
        ws.emit(["EOSE", subId]);
      };

      const results = await searchProfilesRanked("newfriend", 5);

      const reqFrames = sentFrames.filter((f) => f[0] === "REQ");
      expect(reqFrames).toHaveLength(2);
      expect((reqFrames[0][2] as { search: string }).search).toBe(
        `newfriend observer:${BRAINSTORM_HOUSE_OBSERVER}`,
      );
      expect((reqFrames[1][2] as { search: string }).search).toBe(
        `newfriend observer:${BRAINSTORM_HOUSE_OBSERVER} include:spam`,
      );
      expect(results.ranked).toBe(false);
      // The exact name comes before a name that only starts with it.
      expect(results.profiles.map((p) => p.name)).toEqual(["NewFriend", "newfriend-fan"]);
    });

    it("returns [] without falling back to a global kind-0 relay scan when Brainstorm finds nothing", async () => {
      clientMocks.getCurrentUser.mockReturnValue(null);
      reqHandler = (ws, subId) => {
        ws.emit(["EOSE", subId]);
      };

      const results = await searchProfiles("zzzznotfound999", 5);

      expect(results).toEqual([]);
      expect(clientMocks.fetchEvents).not.toHaveBeenCalled();
    });
  });
});
