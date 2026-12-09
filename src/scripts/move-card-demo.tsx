/**
 * Dev-only preview of the image attached to move posts. Open
 * http://localhost:<port>/?demo=movecard to see a few moves drawn with the
 * real renderer (short word, long word with a blank, a bingo, a bonus word).
 * Add &editor=1 to open the turn editor with the first one, as a player
 * sees it before signing.
 */
import { useEffect, useState } from "react";
import { ZapNudgeModal } from "../components/ZapNudgeModal";
import { buildTurnShareText } from "../utils/turnShareText";
import type { BoardTile } from "../types/game";
import { renderMoveCard, moveCardAlt, type MoveCardData } from "../utils/moveCard";

const BASE: Record<string, string | BoardTile> = {
  "4,7": "K",
  "5,7": { letter: "I", isBlank: true },
  "6,7": "T",
  "7,7": "E",
  "3,8": "B",
  "4,8": "A",
  "5,8": "S",
  "6,8": "E",
};

const SAMPLES: MoveCardData[] = [
  {
    // A bingo under BASE, with the C played as a blank.
    word: "QUIXOTIC",
    points: 98,
    board: {
      ...BASE,
      ...Object.fromEntries(
        Array.from("QUIXOTI").map((ch, i) => [`${i + 2},9`, ch]),
      ),
      "9,9": { letter: "C", isBlank: true },
    },
    placed: Array.from({ length: 8 }, (_, i) => ({ x: i + 2, y: 9 })),
    playerName: "Daniel",
    opponentName: "Tico 🇨🇷",
    playerScore: 152,
    opponentScore: 119,
    bingo: true,
  },
  {
    word: "ZAP",
    points: 34,
    board: { ...BASE, "8,6": "Z", "8,7": "A", "8,8": "P" },
    placed: [
      { x: 8, y: 6 },
      { x: 8, y: 7 },
      { x: 8, y: 8 },
    ],
    playerName: "Daniel",
    opponentName: "A very long display name that will not fit",
    playerScore: 61,
    opponentScore: 74,
  },
  {
    word: "BITCOIN",
    points: 76,
    board: {
      ...BASE,
      "3,9": "I",
      "3,10": "T",
      "3,11": "C",
      "3,12": { letter: "O", isBlank: true },
      "3,13": "I",
      "3,14": "N",
    },
    placed: [9, 10, 11, 12, 13, 14].map((y) => ({ x: 3, y })),
    playerName: "nami",
    opponentName: "Daniel",
    playerScore: 140,
    opponentScore: 140,
    bonusWords: ["BITCOIN"],
  },
];
const DEMO_OPPONENT = "a".repeat(64);
const DEMO_NPUB = "npub1424242424242424242424242424242424242424242424242424qamrcaj";
const DEMO_LINK = "https://www.wordswithzaps.top/?gameId=6bf81bf9-219d-4e13-a900-dafc75dae915";

// &bonus=1: Bitcoin and Nostr bonus words, today's card beside the 2.0 colors.
const BONUS_SAMPLES: MoveCardData[] = [
  SAMPLES[2],
  {
    word: "RELAY",
    points: 44,
    board: {
      ...BASE,
      "8,6": "R",
      "8,7": "E",
      "8,8": "L",
      "8,9": "A",
      "8,10": "Y",
    },
    placed: [6, 7, 8, 9, 10].map((y) => ({ x: 8, y })),
    playerName: "Daniel",
    opponentName: "Seth",
    playerScore: 188,
    opponentScore: 135,
    bonusWords: ["RELAY"],
  },
  {
    word: "SATS",
    points: 30,
    board: { ...BASE, "2,9": "S", "3,9": "A", "4,9": "T", "5,9": "S" },
    placed: [2, 3, 4, 5].map((x) => ({ x, y: 9 })),
    playerName: "Daniel",
    opponentName: "Seth",
    playerScore: 218,
    opponentScore: 135,
    bonusWords: ["SATS"],
  },
];

function BonusCompare() {
  const [pairs, setPairs] = useState<[string, string][]>([]);
  useEffect(() => {
    Promise.all(
      BONUS_SAMPLES.map(async (s) => {
        const [a, b] = await Promise.all([renderMoveCard(s), renderMoveCard(s, { bonusColors: true })]);
        return [URL.createObjectURL(a), URL.createObjectURL(b)] as [string, string];
      }),
    ).then(setPairs);
  }, []);
  return (
    <div style={{ padding: 24, display: "grid", gap: 28, color: "#ccc" }}>
      {pairs.map(([a, b], i) => (
        <div key={a} className="bonus-pair" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          {[a, b].map((u, j) => (
            <figure key={u} style={{ margin: 0 }}>
              <figcaption style={{ fontSize: 14, marginBottom: 6 }}>
                {BONUS_SAMPLES[i].word}: {j === 0 ? "today" : "2.0 colors"}
              </figcaption>
              <img src={u} alt="" style={{ width: "100%", borderRadius: 10, display: "block" }} />
            </figure>
          ))}
        </div>
      ))}
    </div>
  );
}

export default function MoveCardDemo() {
  return new URLSearchParams(window.location.search).get("bonus") === "1" ? <BonusCompare /> : <MoveCards />;
}

function MoveCards() {
  const [urls, setUrls] = useState<string[]>([]);
  const [editorOpen, setEditorOpen] = useState(
    () => new URLSearchParams(window.location.search).get("editor") === "1",
  );
  useEffect(() => {
    let live = true;
    Promise.all(SAMPLES.map((s) => renderMoveCard(s))).then((blobs) => {
      if (live) setUrls(blobs.map((b) => URL.createObjectURL(b)));
    });
    return () => {
      live = false;
    };
  }, []);
  return (
    <div style={{ padding: 24, display: "grid", gap: 24, color: "#ccc" }}>
      <h1 style={{ color: "#ffcc00", margin: 0 }}>Move card demo</h1>
      {urls.map((u, i) => (
        <figure key={u} style={{ margin: 0 }}>
          <img
            src={u}
            alt={moveCardAlt(SAMPLES[i])}
            className="move-card-sample"
            style={{ width: 900, maxWidth: "100%", borderRadius: 12, display: "block" }}
          />
          <figcaption style={{ fontSize: 13, marginTop: 6 }}>{moveCardAlt(SAMPLES[i])}</figcaption>
        </figure>
      ))}
      <button type="button" onClick={() => setEditorOpen(true)} style={{ justifySelf: "start" }}>
        Open turn editor
      </button>
      <ZapNudgeModal
        open={editorOpen}
        word={SAMPLES[0].word}
        points={SAMPLES[0].points}
        myScore={SAMPLES[0].playerScore}
        opponentScore={SAMPLES[0].opponentScore}
        opponentLabel={SAMPLES[0].opponentName}
        walletConnected
        zapsDisabled={false}
        shareText={buildTurnShareText(
          { word: SAMPLES[0].word, points: SAMPLES[0].points, isFirstMove: false, kind: "move" },
          { opponentNpub: DEMO_NPUB, opponentLabel: SAMPLES[0].opponentName, gameLink: DEMO_LINK },
        )}
        gameLink={DEMO_LINK}
        authorName={SAMPLES[0].playerName}
        mentionNames={{ [DEMO_OPPONENT]: SAMPLES[0].opponentName }}
        moveImage={urls[0] ? { src: urls[0], alt: moveCardAlt(SAMPLES[0]) } : null}
        moveImageStatus={urls[0] ? "ready" : "drawing"}
        onConfirm={async ({ includeImage }) => {
          await new Promise((r) => setTimeout(r, 600));
          if (includeImage) throw new Error("The snapshot didn't upload (demo). Nothing was posted. Try again, or uncheck \"Include snapshot\".");
          setEditorOpen(false);
        }}
        onClose={() => setEditorOpen(false)}
      />
    </div>
  );
}
