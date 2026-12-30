/**
 * The image for an invite link's preview, naming whoever the link is from. The
 * name is looked up, never taken from the address, so nobody can make this site
 * serve a picture saying something else. An empty `with` is the page for making
 * an invite. Any failure gives the usual image.
 */
import { SITE_ORIGIN } from "./_lib/gamePreview.js";
import { inviteImage } from "./_lib/inviteImage.js";
import { STEP_TIMEOUT_MS, findInviter } from "./_lib/previewLookup.js";

export const config = { runtime: "nodejs", maxDuration: 15 };

async function load(path: string, origin: string): Promise<ArrayBuffer> {
  const res = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(STEP_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.arrayBuffer();
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const who = url.searchParams.get("with");
  try {
    const [name, background, font] = await Promise.all([
      who ? findInviter(who, url.origin) : null,
      load("/assets/wwz_invite_image.png", url.origin),
      load("/assets/fonts/SpaceGrotesk-Bold.ttf", url.origin),
    ]);
    if (name || who === "") {
      const bytes = Array.from(new Uint8Array(background), (b) => String.fromCharCode(b)).join("");
      const png = `data:image/png;base64,${btoa(bytes)}`;
      // Drawn in full before answering, so a failure can still fall back.
      return new Response(await inviteImage(name, png, font).arrayBuffer(), {
        headers: {
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
        },
      });
    }
  } catch (err) {
    console.warn("Invite image not drawn:", err);
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${SITE_ORIGIN}/assets/wwz_social_image.png`,
      "Cache-Control": "public, max-age=60, s-maxage=120",
    },
  });
}
