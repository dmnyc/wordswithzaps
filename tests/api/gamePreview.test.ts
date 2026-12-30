import { describe, expect, it } from "vitest";
import {
  fallbackHtml,
  gameAddresses,
  gameIdFromUrl,
  gamePageUrl,
  gamePlayers,
  injectGamePreview,
  injectInvitePreview,
  injectNewInvitePreview,
  inviterName,
  isPreviewBot,
  pickGamePreview,
  previewDescription,
  wantsPreview,
  writeRelaysFrom,
  type PreviewEvent,
} from "../../api/_lib/gamePreview";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const GAME_ID = "6f0d9fc4-31d9-44b8-9429-9a48751b9f2c";

const ev = (over: Partial<PreviewEvent>): PreviewEvent => ({
  id: Math.random().toString(16).slice(2),
  pubkey: A,
  created_at: 100,
  kind: 1,
  tags: [],
  content: "",
  ...over,
});

const imeta = (url: string, extra: string[] = []) => [
  "imeta",
  `url ${url}`,
  "m image/png",
  "dim 1200x630",
  ...extra,
];

const INDEX = `<!doctype html><html><head>
<meta property="og:title" content="Words With Zaps" />
<meta
    property="og:description"
    content="A word game with Bitcoin Lightning zaps on Nostr"
/>
<meta property="og:image" content="https://wordswithzaps.top/assets/wwz_social_image.png" />
<meta name="twitter:description" content="default" />
<meta name="twitter:image" content="https://wordswithzaps.top/assets/wwz_social_image.png" />
</head><body></body></html>`;

describe("wantsPreview", () => {
  const chrome = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36";
  const asks = (headers: Record<string, string>) => wantsPreview(new Headers(headers));

  it("tells a page being read by a script from one being opened", () => {
    expect(asks({ "user-agent": chrome, "sec-fetch-dest": "empty" })).toBe(true);
    expect(asks({ "user-agent": chrome, "sec-fetch-dest": "document" })).toBe(false);
    expect(asks({ "user-agent": chrome, "sec-fetch-dest": "iframe" })).toBe(false);
    expect(asks({ "user-agent": chrome })).toBe(false);
    expect(asks({ "user-agent": "Twitterbot/1.0" })).toBe(true);
    expect(asks({})).toBe(false);
  });
});

describe("isPreviewBot", () => {
  it("matches link-preview fetchers", () => {
    for (const ua of [
      "Twitterbot/1.0",
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
      "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
      "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
      "TelegramBot (like TwitterBot)",
      "WhatsApp/2.23.20.0",
      "Mozilla/5.0 (compatible; Bluesky Cardyb/1.1; +mailto:support@bsky.app)",
      "Go-http-client/1.1",
    ]) {
      expect(isPreviewBot(ua), ua).toBe(true);
    }
  });

  it("leaves real browsers alone", () => {
    for (const ua of [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
    ]) {
      expect(isPreviewBot(ua), ua).toBe(false);
    }
    expect(isPreviewBot(null)).toBe(false);
  });
});

describe("gameIdFromUrl", () => {
  it("reads a well-formed gameId", () => {
    expect(gameIdFromUrl(`https://www.wordswithzaps.top/?gameId=${GAME_ID}&p=${A}`)).toBe(GAME_ID);
  });

  it("reads a short link, and points the preview at it", () => {
    const page = gamePageUrl(GAME_ID);
    expect(page).toMatch(/^https:\/\/wordswithzaps\.top\/g\/\w{22}$/);
    expect(gameIdFromUrl(page)).toBe(GAME_ID);
    expect(gameIdFromUrl("https://www.wordswithzaps.top/g/k7m2xq9rtd")).toBe("k7m2xq9rtd");
    expect(gamePageUrl(null)).toBe("https://wordswithzaps.top/");
  });

  it("rejects missing or malformed ids", () => {
    expect(gameIdFromUrl("https://wordswithzaps.top/")).toBeNull();
    expect(gameIdFromUrl("https://wordswithzaps.top/?gameId=<script>")).toBeNull();
    expect(gameIdFromUrl("not a url")).toBeNull();
  });
});

describe("game players and addresses", () => {
  it("collects authors and p tags, and one address per author", () => {
    const games = [
      ev({ kind: 30078, pubkey: A, tags: [["d", `wordswithzaps_v1_${GAME_ID}`], ["p", A], ["p", B]] }),
      ev({ kind: 30078, pubkey: A, tags: [["p", "not-hex"]] }),
    ];
    expect(gamePlayers(games).sort()).toEqual([A, B]);
    expect(gameAddresses(games, GAME_ID)).toEqual([`30078:${A}:wordswithzaps_v1_${GAME_ID}`]);
  });
});

describe("pickGamePreview", () => {
  it("uses the newest player post that has an image", () => {
    const notes = [
      ev({ created_at: 100, tags: [imeta("https://blossom.band/old.png")], content: "Played CAT" }),
      ev({ created_at: 300, pubkey: B, content: "No image here" }),
      ev({
        created_at: 200,
        pubkey: B,
        tags: [imeta("https://blossom.band/new.png", ["alt Board after OCEAN"])],
        content: "Played OCEAN for 18 points in #WordsWithZaps — your turn nostr:npub1abc!\n\nhttps://blossom.band/new.png\n\nhttps://wordswithzaps.top/?gameId=1",
      }),
    ];
    expect(pickGamePreview(notes, [A, B])).toEqual({
      imageUrl: "https://blossom.band/new.png",
      imageAlt: "Board after OCEAN",
      width: 1200,
      height: 630,
      description: "Played OCEAN for 18 points in #WordsWithZaps — your turn!",
    });
  });

  it("ignores posts by people outside the game", () => {
    const notes = [ev({ pubkey: C, created_at: 999, tags: [imeta("https://evil.example/x.png")] })];
    expect(pickGamePreview(notes, [A, B])).toBeNull();
  });

  it("ignores non-https and non-image media, and falls back to inline image links", () => {
    expect(
      pickGamePreview([ev({ tags: [imeta("http://insecure.example/x.png")] })], [A]),
    ).toBeNull();
    expect(
      pickGamePreview([ev({ tags: [["imeta", "url https://x.example/v.mp4", "m video/mp4"]] })], [A]),
    ).toBeNull();
    expect(
      pickGamePreview([ev({ content: "Look https://cdn.example/card.webp" })], [A])?.imageUrl,
    ).toBe("https://cdn.example/card.webp");
  });
});

describe("previewDescription", () => {
  it("strips links and mentions and shortens long text", () => {
    expect(previewDescription("Hi nostr:npub1xyz , see https://a.b/c")).toBe("Hi, see");
    expect(previewDescription("It's your turn, nostr:npub1xyz!")).toBe("It's your turn!");
    expect(previewDescription("x".repeat(300)).length).toBe(200);
  });
});

describe("writeRelaysFrom", () => {
  it("keeps write relays from each author's newest list", () => {
    const lists = [
      ev({ kind: 10002, pubkey: A, created_at: 1, tags: [["r", "wss://stale.example"]] }),
      ev({
        kind: 10002,
        pubkey: A,
        created_at: 2,
        tags: [
          ["r", "wss://write.example/"],
          ["r", "wss://read.example", "read"],
          ["r", "ws://localhost:7777"],
        ],
      }),
    ];
    expect(writeRelaysFrom(lists)).toEqual(["wss://write.example"]);
  });
});

describe("injectGamePreview", () => {
  it("replaces the default image and description, including multi-line tags", () => {
    const out = injectGamePreview(
      INDEX,
      {
        imageUrl: "https://blossom.band/new.png",
        imageAlt: 'Board "after" OCEAN',
        width: 1200,
        height: 630,
        description: "Played OCEAN",
      },
      `https://wordswithzaps.top/?gameId=${GAME_ID}`,
    );
    expect(out).not.toContain("wwz_social_image.png");
    expect(out).toContain('<meta property="og:image" content="https://blossom.band/new.png" />');
    expect(out).toContain('<meta name="twitter:image" content="https://blossom.band/new.png" />');
    expect(out).toContain('<meta property="og:description" content="Played OCEAN" />');
    expect(out).toContain('<meta name="twitter:description" content="Played OCEAN" />');
    expect(out).toContain('content="Board &quot;after&quot; OCEAN"');
    expect(out).toContain('<meta property="og:image:width" content="1200" />');
    expect(out).toContain(`<meta property="og:url" content="https://wordswithzaps.top/?gameId=${GAME_ID}" />`);
    expect(out).not.toContain("A word game with Bitcoin Lightning zaps on Nostr");
  });

  it("escapes the page link in the fallback page", () => {
    expect(fallbackHtml('https://x/?a="<b>')).toContain('href="https://x/?a=&quot;&lt;b&gt;"');
  });
});

describe("invite previews", () => {
  const profile = (created_at: number, content: string) =>
    ev({ kind: 0, pubkey: A, created_at, content });

  it("uses the newest profile's name", () => {
    const profiles = [
      profile(2, JSON.stringify({ name: "theo", display_name: " Theo\nS " })),
      profile(1, JSON.stringify({ name: "old" })),
    ];
    expect(inviterName(profiles, A)).toBe("Theo S");
    expect(inviterName([profile(1, "not json")], A)).toBeNull();
    expect(inviterName([profile(1, "{}")], A)).toBeNull();
    expect(inviterName([], A)).toBeNull();
  });

  it("names the inviter in the title, text and image, as plain text", () => {
    const link = "https://wordswithzaps.top/with/theo";
    const out = injectInvitePreview(INDEX, `$'"<b>`, link, "theo&x");
    const name = "$'&quot;&lt;b&gt;";
    const title = `${name} invited you to play Words With Zaps`;
    const text = `Start a game with ${name}. No Nostr account needed.`;
    const image = "https://wordswithzaps.top/api/invite-image?with=theo%26x";
    for (const [key, value] of [["title", title], ["description", text], ["image", image]]) {
      expect(out).toContain(`<meta property="og:${key}" content="${value}" />`);
      expect(out).toContain(`<meta name="twitter:${key}" content="${value}" />`);
    }
    expect(out).not.toContain("wwz_social_image.png");
  });

  it("gives the page for making an invite its own title", () => {
    const out = injectNewInvitePreview(INDEX, "https://wordswithzaps.top/with");
    expect(out).toContain('<meta property="og:title" content="Share Words With Zaps with a friend" />');
    expect(out).toContain('<meta property="og:url" content="https://wordswithzaps.top/with" />');
    expect(out).toContain('<meta property="og:image" content="https://wordswithzaps.top/api/invite-image?with=" />');
    expect(out).not.toContain("wwz_social_image.png");
  });
});
