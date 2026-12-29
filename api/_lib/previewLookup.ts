/** What the link-preview functions read: relays, and who an invite link is from. */
import { verifyEvent, type Event } from "nostr-tools/pure";
import { PREVIEW_METADATA_RELAYS, PREVIEW_RELAYS, inviterName, type PreviewEvent } from "./gamePreview.js";
import { keyOfName, keyOfNpub } from "../../src/utils/invite.js";

export const STEP_TIMEOUT_MS = 2500;
// Once some relay has answered, give the rest this long to add newer events.
const GRACE_MS = 700;

export type Filter = Record<string, unknown>;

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
export function query(relays: string[], filter: Filter): Promise<PreviewEvent[]> {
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
export async function findInviter(who: string, origin: string): Promise<string | null> {
  const npubKey = keyOfNpub(who);
  const pubkey = npubKey ?? keyOfName(await loadNames(origin), who);
  if (!pubkey) return null;
  const profiles = await query([...PREVIEW_METADATA_RELAYS, ...PREVIEW_RELAYS.slice(0, 3)], {
    kinds: [0],
    authors: [pubkey],
  });
  return inviterName(profiles, pubkey) ?? (npubKey ? "A friend" : who);
}
