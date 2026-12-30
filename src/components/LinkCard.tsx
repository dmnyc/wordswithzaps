/**
 * A link to this site as other apps show it: the picture, title and text from
 * the page's own preview. Other sites can't be read from a browser, so their
 * links stay links.
 */
import { useEffect, useState } from "react";
import { shortLinkLabel, sitePathOf } from "../utils/shareUrl";
import "./LinkCard.css";

interface LinkPreview {
  title: string;
  description?: string;
  image?: string;
}

const TIMEOUT_MS = 15_000;
const found = new Map<string, LinkPreview>();

async function loadPreview(path: string): Promise<LinkPreview | null> {
  const known = found.get(path);
  if (known) return known;
  // The site answers a script with the preview, not the app (middleware.ts).
  const res = await fetch(path, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) return null;
  const page = new DOMParser().parseFromString(await res.text(), "text/html");
  const tag = (name: string) =>
    page.querySelector(`meta[property="og:${name}"]`)?.getAttribute("content")?.trim() || undefined;
  const title = tag("title");
  if (!title) return null;
  const preview = { title, description: tag("description"), image: tag("image") };
  found.set(path, preview);
  return preview;
}

export default function LinkCard({ url }: { url: string }) {
  const path = sitePathOf(url);
  const [preview, setPreview] = useState<LinkPreview | null>(
    () => (path !== null && found.get(path)) || null,
  );
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    if (path === null) return;
    let live = true;
    loadPreview(path)
      .catch(() => null)
      .then((p) => {
        if (live) setPreview(p);
      });
    return () => {
      live = false;
    };
  }, [path]);

  return (
    <a className="link-card" href={url} target="_blank" rel="noopener noreferrer" title={url}>
      {preview?.image && !imageFailed && (
        <img
          className="link-card-image"
          src={preview.image}
          alt=""
          onError={() => setImageFailed(true)}
        />
      )}
      <span className="link-card-text">
        {preview && <strong>{preview.title}</strong>}
        {preview?.description && <span>{preview.description}</span>}
        <span className="link-card-url">{shortLinkLabel(url)}</span>
      </span>
    </a>
  );
}
