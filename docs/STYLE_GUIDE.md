# Words With Zaps style guide

The art direction for Words With Zaps: the app, the images it posts, and the
2.0 prize tiles. Everything here is either in the code today or decided for
2.0 (marked **2.0**). The same guide lives in the Words With Zaps Figma file
on the "Style guide" page; when one changes, change the other.

## Principles

1. **Tiles are physical.** A tile is a small square of material: cream
   composition for letters, bright bonus-word metal for 2.0 bonus words,
   anodized metal and pearl for prize tiles. It has a face gradient, a top highlight and a soft shadow.
2. **One light source.** Light comes from the top left. Connected tiles (a
   word on the board, the played word on a move card, the logo) share one
   light: the gradient and sheen are drawn across the whole group and each
   tile shows its slice. Never repeat the same highlight on every tile.
3. **Dark board, warm tiles, one yellow.** The interface is near-black. Yellow
   (`#ffcc00`) is the only brand accent: the current move, the active player,
   primary buttons, zaps. Don't introduce a second accent; 2.0 family colors
   belong to prize tiles and bonus words only.
4. **What you see is what you sign.** Anything posted to Nostr is previewed
   exactly as it will be published (text, mentions as names, images) before
   the player signs it.
5. **Calm motion.** Motion confirms an action; it never decorates. Every
   animation respects `prefers-reduced-motion`.

## Color

### Interface (`src/index.css`)

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0b0b0b` | Page background |
| `--bg-soft` | `#141414` | Inputs, inset areas |
| `--panel` | `#1b1b1b` | Panels, modals |
| `--panel-elevated` | `#232323` | Raised panels |
| `--text` | `#f5f5f5` | Body text |
| `--text-muted` | `#9a9a9a` | Secondary text, hints |
| `--accent` | `#ffcc00` | Brand yellow |
| `--accent-soft` | `#ffd84d` | Yellow hover |
| `--success` | `#68d391` | Success states |
| `--danger` | `#ff5b5b` | Errors, destructive actions |

Primary buttons are a vertical yellow gradient `#ffcc00 → #e6b800` with
near-black text `#0b0b0b`. In the 2.0 look they are brushed gold (`src/gold.css`);
disabled buttons, switches, dots and badges stay flat yellow. Cancel during a send countdown is red `#e5484d`
with white text.

### Board squares (`Board.css`)

Each square is a 145° gradient with a light label.

| Square | Gradient | Label |
|---|---|---|
| Empty | `#1a1a1a` | none |
| DW (double word) | `#5c3a3a → #4a2e2e` | `#e8a0a0` |
| QL (quad letter) | `#1a4a5c → #143a48` | `#7ec8e3` |
| DL (double letter) | `#3a4a5c → #2e3e4a` | `#a0c4e8` |
| Zap (corners, +21) | `#4a3a10 → #3a2a08` | yellow bolt |
| Center | `#f5c518 → #d4a912` (inverted) | dark bolt |

### Letter tiles (`Tile.css`)

| State | Face | Letter |
|---|---|---|
| In the rack | `#f5f0e0 → #e8e0c8` | `#1a1a1a` |
| On the board | `#e8e0c8 → #d8d0b8` | `#1a1a1a` |
| This move (move card) | `#ffdb33 → #e0b000` | `#1a1a1a` |
| Opponent's last move | board face + yellow glow `rgba(255,204,0,.6)` | `#1a1a1a` |
| Blank | `#fbf8ef → #efe9d8` | teal `#1f6f8b`, no value |
| Bonus word, **1.12** (flat; board, snapshots and cards) | Bitcoin `#f7931a → #d57e16`, Nostr `#8a5cf6 → #774fd4` | white, shadow `rgba(0,0,0,.22)` |
| Bonus word, **2.0** (metal) | bonus-word metal (below) | white, shadow `rgba(0,0,0,.3)` |

Point values are `#4a4a4a`.

### 2.0 family colors (prize tiles and bonus words)

| Family | Color `--c` | Light `--a` | Accent `--b` |
|---|---|---|---|
| Wordsmith | `#3b82f6` | `#79b4ff` | `#8a6cff` |
| Challenger | `#e5486b` | `#ff7aa0` | `#ffad6b` |
| Zapathon | `#f2b500` | `#ffe27a` | `#ffb347` |
| Big if True | `#14b88a` | `#5ff2c8` | `#3aa8ff` |
| Cornered | `#f5e663` | `#fff6a8` | `#d8f27a` |
| Orange Pilled (Bitcoin words) | `#f7931a` | `#ffb347` | `#ff6a00` |
| Purple Pilled (Nostr words) | `#8a5cf6` | `#c39bff` | `#5b7cff` |
| Get Good | `#22b8cf` | `#7ee8f5` | `#5b7cff` |
| The Great Wordsmith | `#e5342b` | `#ff8a70` | `#ffcc00` |
| Rack Star | `#84cc16` | `#c6f56b` | `#3ad6a0` |

Bonus words use the Orange Pilled or Purple Pilled color. Nostr words are
NIP, NOSTR, NYM, PUBKEY, RELAY and ZAP (and their plurals); every other bonus word
is a Bitcoin word.

## Materials (2.0)

All metals are drawn at 145° with the top-left light, plus a soft-light sheen
streak at 115° (`transparent 30%, white at alpha A 45%, transparent 58%`) and a
thin top highlight. Prize tiles and bonus-word tiles use different recipes; don't
swap them.

**Anodized** (prize tile level II only). Five stops in the family color `c`,
from light to dark to light to dark; sheen A = .45, top highlight
`rgba(255,255,255,.5)`:

| Stop | Color |
|---|---|
| 0% | `c` mixed 55% with white |
| 28% | `c` |
| 60% | `c` mixed 40% with black |
| 84% | `c` mixed 80% with white |
| 100% | `c` mixed 25% with black |

The symbol is white with a 1px drop shadow `rgba(0,0,0,.5)`.

**Flat bonus colors** (1.12: the game board, snapshots and cards). The family color with the
same soft top-left to bottom-right shading as the cream tiles (`c` to `c`
mixed 86% with black). Saved the metal below for 2.0. In code,
`bonusColors: "flat"` is the default for `renderMoveCard`; `"metal"` is 2.0.
The game board has the metal under `:root[data-look="2"]` (`Tile.css`), which
`App.tsx` sets for early access testers. Snapshots stay flat until 2.0.

**Bonus-word metal** (2.0; Bitcoin and Nostr bonus-word tiles only; `fillBonusMetal`
in `src/utils/moveCard.ts`). Lighter and brighter than the prize tiles, so a
word reads clearly on the dark board: two bright bands with a short, shallow
dip between them, so the middle never goes muddy. Six stops in `c` (orange
`#f7931a` for Bitcoin words, purple `#8a5cf6` for Nostr words); sheen A = .4,
top highlight `rgba(255,255,255,.35)`:

| Stop | Color |
|---|---|
| 0% | `c` mixed 60% with white |
| 24% | `c` |
| 46% | `c` mixed 78% with black |
| 68% | `c` mixed 62% with white |
| 86% | `c` |
| 100% | `c` mixed 60% with black |

Letters and values are white with a soft drop shadow `rgba(0,0,0,.3)`. The
light's frame is the whole word, never one tile (principle 2).

**Gold** (2.0; the yellow tiles in the logos, word art and the loading tile). One light across the
whole word, 0% `#b88a00`, 14% `#ffd84a`, 27% `#fff6c2`, 40% `#ffd21f`, 62%
`#d29e00`, 80% `#ffe27a`, 100% `#8a6400`, with a sheen at 27% and a thin top
highlight. The files are `*_gold.svg` in `public/assets/`, shown by `BrandArt`.
Buttons use a softer version without the dark ends, so labels stay readable.

**Iridescent steel** (level I). Silver base with an iridescent tint; dark
symbol; strip in the family color.

**Pearl** (level III). `#fff → #cfe9ff → #e7d2ff → #ffe3b8 → #c8f5e0 →
#d9d4ff → #a9a1c9` at 145°; dark symbol `#2a2140`; strip in the family color.

**Black legendary** (level IV). Black metal, iridescent symbol and strip
(`#cfe9ff, #e7d2ff, #ffe3b8, #c8f5e0, #d9d4ff`), gold ring.

## Typography

| Role | Face | Notes |
|---|---|---|
| Interface | Space Grotesk 400/500/600/700, then IBM Plex Sans, system-ui | Loaded from Google Fonts |
| Tile letters and values | Helvetica Neue 700, then Helvetica, Arial | Letter 20px on a 36px tile (0.556), centered; value 9px (0.25), 3px from the right, 2px from the bottom. Scale these ratios, never change them. |
| Post previews (old) | JetBrains Mono | Being replaced by the real note preview |

Images the app draws (move cards) use the same faces: Space Grotesk for text,
Helvetica Neue for tiles.

## Logo

Three lockups, all built from tiles, in `public/assets/`:

- `wwz_logo_full_horiz.svg`: WORDS WITH in black tiles, ZAPS in yellow, one row.
  Used across the top of the challenge card (1000px wide).
- `wwz_logo_stack.svg`: the same in three rows (login, welcome, about).
- `wwz_logo_abbr_horiz.svg`: W W Z (black, black, yellow), with the name set
  beside it in Space Grotesk 700 when there's room (move cards, narrow nav).

On canvas, use the PNG of a lockup (2×), not the SVG: the SVGs embed
images, which can block a canvas from exporting in Safari.

## Move card (the snapshot on move posts)

- 1200 × 630, background `#121212`, drawn on the poster's device.
- Left: the board at 540px, this move's tiles lit yellow. Right column at
  x = 655: the W W Z lockup with the name, a 28px avatar with "NAME PLAYED",
  the word as tiles (76px max), the points at 104px in yellow, bonus chips,
  both players as stacked full-width rows (32px avatar, name, score; leader
  tinted yellow), and the footer.
- Footer on every card: `#WordsWithZaps` on the left edge and
  `wordswithzaps.top` on the right edge, 16px muted. On cards with a board,
  the edges are the right column's; on the challenge card, the card's (100px in).
- Chips: 32px high, radius 8, tinted background with colored text. 2.0 bonus
  chips carry the family symbol (₿ or the ostrich) and say "Bitcoin word X" or
  "Nostr word X".
- Alt text: "NAME played WORD for N points in Words With Zaps. Score: …".

## Challenge and result cards

Same 1200 × 630 canvas, palette, tiles, avatars and footer as the move card.

- **Challenge** (the first move's post). No board. The app's tile background
  (`black_tile_bg.svg`, pre-drawn at card size as `card_tile_bg.png`), darkened
  20% at the top to 35% at the bottom as on the page. The full WORDS WITH ZAPS
  logo across the top (1000px), then the two players
  facing each other: 150px avatars with a subtle yellow halo, the challenged
  player's ring yellow, labeled "CHALLENGER" and "YOUR MOVE". The zap bolt
  from the app's zap animation runs down the middle from the top edge to the
  bottom edge, leaning right to left, behind everything (a thin jagged yellow
  stroke, no branches, with a white core
  and a soft glow), with a plain white "VS" over it. Below: the opening word as
  tiles with its points (no label), or "PASS" / "SWAP".
- **Winner.** The final board on the left. Right column: "WINNER", the
  winner's 84px avatar with a yellow ring and their name, the final score at
  92px (winner's number yellow), "vs" with the opponent, then one row with
  "BEST WORD" on the left and "N WORDS PLAYED" on the right, the best word as
  tiles under it.
- **Tie.** As the winner card, labeled "TIED GAME", both players listed, both
  scores white.
- **Names never sit in narrow boxes.** Give each name a full row or half the
  card, shrink the type to fit, and only then cut with "…".
- **Avatars** fall back to a gray disc with the initial when a picture is
  missing, slow (over 2 seconds), broken, or blocked for cross-origin use.

## Prize tiles (2.0)

- Called **prize tiles**, never "badges", in the interface, code and docs.
- Each tile shows only a symbol, never a word. A colored strip along the
  bottom carries 1 to 4 pips for the level; levels unlock strictly in order.
- Materials by level: I iridescent steel, II anodized family color, III pearl,
  IV black legendary with a gold ring. Get Good has no level IV; Genius is pearl.
- The Great Wordsmith is one of a kind: level IV material, no pips, and never
  shown or counted until it's earned (`hidden` in the catalog). Posts about it
  don't say how it was earned.
- Symbols are vector shapes, never emoji. Keep each symbol's source and
  license in a code comment next to it.

| Prize tile | Symbol | Source and license |
|---|---|---|
| Wordsmith | Quill | Feather "feather" icon, MIT |
| Challenger | Boxing glove, side view | Eaton Brightlayer UI via SVG Repo, BSD-3-Clause (keep Eaton's notice) |
| Zapathon | Lightning bolt | WWZ |
| Big if True | Star | WWZ |
| Cornered | Four squares | WWZ |
| Orange Pilled | ₿ | WWZ |
| Purple Pilled | Nostr ostrich | SovrynMatt, [Nostr-Website-Button-Design](https://github.com/SovrynMatt/Nostr-Website-Button-Design), free to use per its README (no license file); path via Primal web `qr_nostrich.svg` |
| Shuffler | Sneaker, toe right | SVG Repo 236922, SVG Repo License (not MIT) |
| Word Nerd | Glasses | SVG Repo 482665, public domain |
| Genius | Brain | Vectopus Atlas icons via SVG Repo 455516, MIT |
| The Great Wordsmith | Anvil under a spark | WWZ |
| Rack Star | 🤘 hand | SVG Repo 268341, SVG Repo License (not MIT) |

## Components

- **Composer.** Contenteditable with atomic @mention pills (yellow, never
  breakable), an emoji picker (search, nine group tabs, one group at a time),
  and a send countdown: the Post button fills yellow left to right while it
  counts down; tapping it posts now; a red Cancel sits beside it.
- **Note preview.** A card with the author's avatar (32px) and name, "now ·
  via Words With Zaps", the exact text (mentions as @name in yellow, hashtags
  yellow), attached images full width where their link sits, and the game link
  as a link card.
- **Scoreboard.** The active player's box is tinted yellow with a yellow
  outline. The opponent's avatar (28px) shows when the game header is at least
  800px wide.

## Motion (`src/motion.css`)

Durations: 80ms micro, 150ms quick, 250ms fast, 350ms medium, 400ms slow,
500ms very slow. Easings: smooth out `cubic-bezier(.22,1,.36,1)`, bounce
`cubic-bezier(.34,1.36,.64,1)`. Under reduced motion, animations are off and
states change instantly.

## Writing

- US English everywhere (color, center, canceled).
- "All games", not "lobby". "Practice", not "solo" or "vs computer".
  "Prize tiles", not "badges". "Snapshot", not "image" or "move card", for
  the picture attached to a move post ("Post snapshots", "Include snapshot").
  "Move card" is the code's name for it.
- Short, plain sentences. Say what happened and what to do next ("The
  snapshot didn't upload. Nothing was posted. Try again, or uncheck Include
  snapshot.").
