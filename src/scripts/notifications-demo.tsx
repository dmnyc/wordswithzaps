/**
 * Dev-only playground for the notifications panel. Open with
 * ?demo=notifications on the dev server; add &open=1 to open the panel on
 * load (handy for screenshots). Uses the real NavBar and panel with fake zaps
 * and cached fake profiles; nothing touches relays.
 *
 * Resize to a phone width (480px or less) to see the full-screen sheet.
 */
import { useEffect, useState } from "react";
import NavBar from "../components/NavBar";
import { cacheProfile } from "../nostr/profiles";
import {
  addNotification,
  addNotifications,
  clearNotifications,
  type Notification,
} from "../stores/notificationStore";

const PLAYERS = [
  { name: "AncapCrab", amount: 1, content: "Sure is 😂" },
  { name: "Tico 🇨🇷", amount: 21, content: "☀️ Jungle awaits you" },
  { name: "nami", amount: 20, content: "nice 🫲" },
  { name: "Sergio", amount: 33 },
  { name: "Sergio", amount: 33 },
  { name: "Wordsmith", amount: 2100, content: "That triple word score was brutal" },
  { name: "satoshi_fan", amount: 21 },
  { name: "Plebeian", amount: 50, content: "GG! That last play with QUIXOTIC on the triple word was unreal. Rematch tomorrow?" },
  { name: "nostr_nerd", amount: 21, content: "Your move 👀" },
  { name: "zapper", amount: 5 },
] as const;

const pubkeyFor = (name: string) =>
  Array.from(name)
    .map((c) => c.codePointAt(0)!.toString(16))
    .join("")
    .padEnd(64, "0")
    .slice(0, 64);

let nextId = 0;
// StrictMode runs effects twice in dev; only auto-open once.
let autoOpened = false;

function sampleNotifications(): Notification[] {
  const now = Math.floor(Date.now() / 1000);
  return PLAYERS.map((p, i) => ({
    id: `demo-${nextId++}`,
    type: "zap",
    fromPubkey: pubkeyFor(p.name),
    amount: p.amount,
    content: "content" in p ? p.content : undefined,
    createdAt: now - (i + 1) * 5400,
    read: i > 2,
  }));
}

// The store persists to localStorage, which the real app shares on localhost.
// Keep the real notifications and put them back when the demo page closes.
const STORAGE_KEY = "wwz_notifications_v1";
const savedNotifications = localStorage.getItem(STORAGE_KEY);
window.addEventListener("pagehide", () => {
  if (savedNotifications === null) localStorage.removeItem(STORAGE_KEY);
  else localStorage.setItem(STORAGE_KEY, savedNotifications);
});

for (const p of PLAYERS) {
  cacheProfile({ pubkey: pubkeyFor(p.name), name: p.name, displayName: p.name });
}

export default function NotificationsDemo() {
  const [seeded] = useState(() => {
    clearNotifications();
    addNotifications(sampleNotifications());
    return true;
  });

  useEffect(() => {
    if (!seeded || autoOpened) return;
    if (new URLSearchParams(window.location.search).get("open") === "1") {
      autoOpened = true;
      document.querySelector<HTMLButtonElement>(".notification-bell-btn")?.click();
    }
  }, [seeded]);

  const addZap = () => {
    const p = PLAYERS[Math.floor(Math.random() * PLAYERS.length)];
    addNotification({
      id: `demo-${nextId++}`,
      type: "zap",
      fromPubkey: pubkeyFor(p.name),
      amount: p.amount,
      content: "content" in p ? p.content : undefined,
      createdAt: Math.floor(Date.now() / 1000),
      read: false,
    });
  };

  return (
    <div className="app">
      <NavBar
        user={null}
        onDisconnect={() => {}}
        onBackToLobby={() => {}}
        onOpenAbout={() => {}}
        onOpenWalletSettings={() => {}}
        walletConnected
        walletBalance={1}
        walletType="spark"
        connectionMethod="nip07"
        relayCount={5}
      />
      <div style={{ padding: 24, color: "#ccc", display: "grid", gap: 12, maxWidth: 520 }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>Notifications demo</h1>
        <p style={{ margin: 0 }}>
          Real NavBar and panel with fake zaps. Use the bell, or the buttons
          below. At 480px wide or less the panel opens as a full-screen sheet.
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" onClick={addZap}>Add zap</button>
          <button type="button" onClick={() => addNotifications(sampleNotifications())}>
            Add 10 zaps
          </button>
          <button type="button" onClick={clearNotifications}>Clear</button>
        </div>
      </div>
    </div>
  );
}
