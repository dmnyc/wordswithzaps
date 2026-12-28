/**
 * Serves index.html with a game's card in its Open Graph tags. Middleware
 * sends link-preview fetchers here for game links; players never reach it.
 * Any failure falls back to the default tags, so a preview is never broken.
 */
import { verifyEvent, type Event } from "nostr-tools/pure";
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
  inviterName,
  gamePageUrl,
  gamePlayers,
  injectGamePreview,
  pickGamePreview,
  writeRelaysFrom,
  type GamePreview,
  type PreviewEvent,
} from "./_lib/gamePreview.js";
import { keyOfName, keyOfNpub } from "../src/utils/invite.js";

export const config = { runtime: "nodejs", maxDuration: 15 };

const STEP_TIMEOUT_MS = 2500;
// Once some relay has answered, give the rest this long to add newer events.
const GRACE_MS = 700;
const FOUND_CACHE = "public, max-age=300, s-maxage=600, stale-while-revalidate=86400";
// Games without a card yet may get one soon; check again sooner.
const DEFAULT_CACHE = "public, max-age=60, s-maxage=120, stale-while-revalidate=600";

type Filter = Record<string, unknown>;

/**
 * One REQ to one relay: collect events until EOSE, close, error or timeout.
 * Never throws; a bad relay just contributes nothing.
 */
function queryRelay(relay: string, filter: Filter): Promise<PreviewEvent[]> {
  return new Promise((resolve) => {
    const events: PreviewEvent[] = [];
    const subId = `wwz-preview-${Math.random().toString(36).slice(2, 10)}`;
    let ws: WebSocket | null = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (ws) {
        ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
        try {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(["CLOSE", subId]));
          ws.close();
        } catch {
          /* already closing */
        }
      }
      resolve(events);
    };
    const timer = setTimeout(finish, STEP_TIMEOUT_MS);
    try {
      ws = new WebSocket(relay);
    } catch {
      finish();
      return;
    }
    ws.onopen = () => ws?.send(JSON.stringify(["REQ", subId, filter]));
    ws.onerror = finish;
    ws.onclose = finish;
    ws.onmessage = (msg) => {
      try {
        const data = JSON.parse(String(msg.data));
        if (!Array.isArray(data) || data[1] !== subId) return;
        if (data[0] === "EVENT" && data[2] && verifyEvent(data[2] as Event)) {
          events.push(data[2] as PreviewEvent);
        } else if (data[0] === "EOSE" || data[0] === "CLOSED") {
          finish();
        }
      } catch {
        /* ignore malformed messages */
      }
    };
  });
}

/**
 * Query relays in parallel and merge results by event id. Finishes when every
 * relay is done, or shortly after the first one returns events, so one slow
 * relay doesn't hold up the preview.
 */
function query(relays: string[], filter: Filter): Promise<PreviewEvent[]> {
  return new Promise((resolve) => {
    const byId = new Map<string, PreviewEvent>();
    let pending = relays.length;
    let grace: ReturnType<typeof setTimeout> | null = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (grace) clearTimeout(grace);
      resolve([...byId.values()]);
    };
    if (pending === 0) return finish();
    for (const relay of relays) {
      void queryRelay(relay, filter).then((events) => {
        for (const ev of events) byId.set(ev.id, ev);
        pending -= 1;
        if (pending === 0) finish();
        else if (byId.size > 0 && !grace) grace = setTimeout(finish, GRACE_MS);
      });
    }
  });
}

async function findGamePreview(gameId: string): Promise<GamePreview | null> {
  const games = await query(PREVIEW_RELAYS, {
    kinds: [GAME_KIND],
    "#d": [gameDTag(gameId)],
  });
  if (games.length === 0) return null;
  const players = gamePlayers(games);
  const addresses = gameAddresses(games, gameId);

  const notesFilter: Filter = { kinds: [1], "#a": addresses, authors: players, limit: 100 };
  const [notes, relayLists] = await Promise.all([
    query(PREVIEW_RELAYS, notesFilter),
    query(PREVIEW_METADATA_RELAYS, { kinds: [10002], authors: players }),
  ]);
  const found = pickGamePreview(notes, players);
  if (found) return found;

  // Players who post to their own relays only: look there too.
  const outbox = writeRelaysFrom(relayLists).filter((r) => !PREVIEW_RELAYS.includes(r));
  if (outbox.length === 0) return null;
  return pickGamePreview(await query(outbox, notesFilter), players);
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

async function loadNames(origin: string): Promise<unknown> {
  try {
    const res = await fetch(new URL("/.well-known/nostr.json", origin), {
      signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** Who an invite link is from, or null when it names no one. */
async function findInviter(who: string, origin: string): Promise<string | null> {
  const npubKey = keyOfNpub(who);
  const pubkey = npubKey ?? keyOfName(await loadNames(origin), who);
  if (!pubkey) return null;
  const profiles = await query([...PREVIEW_METADATA_RELAYS, ...PREVIEW_RELAYS.slice(0, 3)], {
    kinds: [0],
    authors: [pubkey],
  });
  return inviterName(profiles, pubkey) ?? (npubKey ? "A friend" : who);
}

function html(body: string, cache: string): Response {
  return new Response(body, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": cache },
  });
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const who = url.searchParams.get("with");
  if (who) {
    const pageUrl = `${SITE_ORIGIN}/with/${encodeURIComponent(who)}`;
    const [index, name] = await Promise.all([
      loadIndexHtml(url.origin),
      findInviter(who, url.origin).catch(() => null),
    ]);
    const page = index ?? fallbackHtml(pageUrl);
    if (!name) return html(page, DEFAULT_CACHE);
    return html(injectInvitePreview(page, name, pageUrl), FOUND_CACHE);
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
