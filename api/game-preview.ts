/**
 * Serves index.html with a game's card in its Open Graph tags. Middleware
 * sends link-preview fetchers here for game links; players never reach it.
 * Any failure falls back to the default tags, so a preview is never broken.
 */
import {
  GAME_KIND,
  PREVIEW_METADATA_RELAYS,
  PREVIEW_RELAYS,
  fallbackHtml,
  gameAddresses,
  gameDTag,
  gameIdFromUrl,
  SITE_ORIGIN,
  injectInvitePreview,
  injectNewInvitePreview,
  gamePageUrl,
  gamePlayers,
  injectGamePreview,
  pickGamePreview,
  writeRelaysFrom,
  type GamePreview,
} from "./_lib/gamePreview.js";
import { STEP_TIMEOUT_MS, findInviter, query, type Filter } from "./_lib/previewLookup.js";

export const config = { runtime: "nodejs", maxDuration: 15 };

const FOUND_CACHE = "public, max-age=300, s-maxage=600, stale-while-revalidate=86400";
// Games without a card yet may get one soon; check again sooner.
const DEFAULT_CACHE = "public, max-age=60, s-maxage=120, stale-while-revalidate=600";

async function findGamePreview(gameId: string): Promise<GamePreview | null> {
  const games = await query(PREVIEW_RELAYS, {
    kinds: [GAME_KIND],
    "#d": [gameDTag(gameId)],
  });
  if (games.length === 0) return null;
  const players = gamePlayers(games);
  const addresses = gameAddresses(games, gameId);

  const notesFilter: Filter = { kinds: [1, 1111], "#a": addresses, authors: players, limit: 100 };
  // Comments name the game in a `q` tag instead.
  const { "#a": _, ...rest } = notesFilter;
  const commentsFilter: Filter = { ...rest, kinds: [1111], "#q": addresses };
  const queryNotes = async (relays: string[]) =>
    (await Promise.all([query(relays, notesFilter), query(relays, commentsFilter)])).flat();
  const [notes, relayLists] = await Promise.all([
    queryNotes(PREVIEW_RELAYS),
    query(PREVIEW_METADATA_RELAYS, { kinds: [10002], authors: players }),
  ]);
  const found = pickGamePreview(notes, players);
  if (found) return found;

  // Players who post to their own relays only: look there too.
  const outbox = writeRelaysFrom(relayLists).filter((r) => !PREVIEW_RELAYS.includes(r));
  if (outbox.length === 0) return null;
  return pickGamePreview(await queryNotes(outbox), players);
}

async function loadIndexHtml(origin: string): Promise<string | null> {
  try {
    const res = await fetch(new URL("/index.html", origin), {
      signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
    });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

function html(body: string, cache: string): Response {
  return new Response(body, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": cache,
      // The same address opens the app itself when a person visits it.
      Vary: "Sec-Fetch-Dest",
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const who = url.searchParams.get("with");
  if (who === "") {
    const pageUrl = `${SITE_ORIGIN}/with`;
    const page = (await loadIndexHtml(url.origin)) ?? fallbackHtml(pageUrl);
    return html(injectNewInvitePreview(page, pageUrl), FOUND_CACHE);
  }
  if (who) {
    const pageUrl = `${SITE_ORIGIN}/with/${encodeURIComponent(who)}`;
    const [index, name] = await Promise.all([
      loadIndexHtml(url.origin),
      findInviter(who, url.origin).catch(() => null),
    ]);
    const page = index ?? fallbackHtml(pageUrl);
    if (!name) return html(page, DEFAULT_CACHE);
    return html(injectInvitePreview(page, name, pageUrl, who), FOUND_CACHE);
  }

  const gameId = gameIdFromUrl(url);
  const pageUrl = gamePageUrl(gameId);

  const [index, preview] = await Promise.all([
    loadIndexHtml(url.origin),
    gameId ? findGamePreview(gameId).catch(() => null) : Promise.resolve(null),
  ]);
  const page = index ?? fallbackHtml(pageUrl);
  if (!preview) return html(page, DEFAULT_CACHE);
  return html(injectGamePreview(page, preview, pageUrl), FOUND_CACHE);
}
