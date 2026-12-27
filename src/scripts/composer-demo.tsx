/**
 * Dev-only: the reply composer on its own, for trying mention pills and for
 * running the editor-matrix cases against it. Open
 * http://localhost:<port>/?demo=composer. Posting is faked.
 */
import { useEffect } from "react";
import ThreadComposer from "../components/ThreadComposer";
import { serializeEditor } from "../composer/mentionEditor";
import { cacheProfile } from "../nostr/profiles";
import type { NostrProfile } from "../types/nostr";

const PEOPLE: NostrProfile[] = [
  { pubkey: "5469636f201f1e81f1f700000000000000000000000000000000000000000000", displayName: "Tico 🇨🇷" },
  { pubkey: "6e616d6900000000000000000000000000000000000000000000000000000000", name: "nami" },
  {
    pubkey: "646a6d6569737472696375006c61720000000000000000000000000000000000",
    displayName: "djmeistricular✝️ 🍊💊⚡️",
  },
];
PEOPLE.forEach(cacheProfile);

declare global {
  interface Window {
    __wwzSerialize?: typeof serializeEditor;
    __wwzPosted?: string[];
  }
}

export default function ComposerDemo() {
  useEffect(() => {
    window.__wwzSerialize = serializeEditor;
    window.__wwzPosted = [];
  }, []);
  return (
    <div style={{ maxWidth: 560, margin: "40px auto", padding: 16, color: "#ddd" }}>
      <h1 style={{ color: "#ffcc00", fontSize: 22 }}>Composer demo</h1>
      <p style={{ fontSize: 14, opacity: 0.8 }}>
        Type <code>@ti</code>, <code>@na</code> or <code>@dj</code> to mention someone. Posting is faked.
      </p>
      <ThreadComposer
        draftKey="composer-demo"
        placeholder="Public reply…"
        // ?delay=3 shows the send countdown; 0 keeps the editor tests instant.
        sendDelaySeconds={Number(new URLSearchParams(window.location.search).get("delay")) || 0}
        mentionCandidates={PEOPLE}
        gifWords={["QI", "GLOW", "RELAY"]}
        onPost={async (text) => {
          window.__wwzPosted?.push(text);
          return { relays: ["wss://demo.relay"] };
        }}
      />
    </div>
  );
}
