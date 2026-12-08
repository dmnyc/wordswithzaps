# Words With Zaps

A two-player crossword game on Nostr, with Bitcoin Lightning zaps.

**Play at [wordswithzaps.top](https://wordswithzaps.top)**

Words With Zaps has no game server and no accounts. Games live on Nostr relays as encrypted events, you sign in with your Nostr key, and you can zap your opponent after each move.

## How to play

1. Sign in with a Nostr signer, or create new keys in the app.
2. Start a new game and pick an opponent by name or npub.
3. Take turns placing tiles. Tap a tile and then a square, or drag it there.
4. After each move you can zap your opponent, post to the game's public thread, or both.

Each game is checked on your device and published to relays, and both players stay in sync from there.

### Rules

Words With Zaps has its own board and scoring. It isn't a Scrabble clone.

- **Board:** 15×15 with Double Letter (DL), Quadruple Letter (QL), and Double Word (DW) squares. There are no triple squares.
- **Zap squares:** the four corners and the center are worth **+21** for each word that uses a newly placed tile on one. The first word must cover the center.
- **Zapathon:** use all 7 tiles in one move for **+42**.
- **Bonus words:** Bitcoin and Nostr words (BITCOIN, HODL, LIGHTNING, NOSTR, ZAP, and more) score **double**.
- **Each turn:** play a word, swap tiles, pass, or resign.

The full rules are in the app: tap the rules button next to the score during a game.

## Features

- **Encrypted games:** game state is encrypted between the two players with NIP-44, and your rack is encrypted to yourself.
- **Zaps:** zap your opponent after a move or nudge them when it's their turn, with an optional message. Incoming zaps show up in the Zaps panel.
- **Game threads:** each game can have a public thread, and moves can be shared as replies.
- **Lobby:** see your active and finished games. Games idle for weeks fade, and after 14 days you can declare a game abandoned.
- **Achievements:** Zapathon, Zap Square, Double Word, and High Score.
- **Player profiles:** open any player's profile from the game and zap them from there.
- **Leaderboard:** you can opt in to publish final scores to the [Gamestr](https://gamestr.io) leaderboard.
- **Mobile:** pinch or double-tap to zoom the board, and drag tiles with your finger.
- **Settings sync:** preferences are stored on Nostr, so they follow you between devices.

## Sign-in

- **Browser extension (NIP-07):** Alby, nos2x, or any NIP-07 signer.
- **Remote signer (NIP-46):** scan a `nostrconnect://` QR code or paste a bunker URL from Amber, Primal, or another remote signer.
- **Private key:** paste an `nsec`, or an `ncryptsec` (NIP-49) with its password.
- **New keys:** create a keypair in the app. You'll be shown your keys to back up before you play.

## Wallets

A wallet is optional. You need one to send zaps.

- **Spark wallet:** a self-custodial Lightning wallet that runs in the browser through the [Breez SDK](https://breez.technology). It can send, receive, show history, and hold a USDB stable balance. You can claim an `@breez.tips` Lightning address. Its recovery phrase is backed up to Nostr, encrypted to your own key with NIP-44.
- **NWC wallet:** connect any Nostr Wallet Connect (NIP-47) wallet with a connection string. The connection string can be backed up to Nostr the same way.
- **Bitcoin Connect:** connect an external wallet through [Bitcoin Connect](https://bitcoin-connect.com).

## Development

Requires Node.js 18 or newer.

```bash
npm install
npm run dev        # start the dev server
npm run build      # typecheck and build
npm run test:run   # run the tests once (npm test watches)
npm run lint
```

### Dev playgrounds

The dev server has pages that render real components with fake data. They're left out of production builds.

- `/?demo=motion`: animations, toasts, and the zap animation.
- `/?demo=notifications`: the Zaps panel with sample zaps. Add `&open=1` to open it on load.
- `/?demo=drag`: the board and rack with sample tiles, for trying mouse and touch drags.

### Dictionary

The app uses `public/dictionaries/wwzwords1.txt`, a word list with game-specific additions like NOSTR, PUBKEY, and ZAP.

To use a different list, set `VITE_DICTIONARY_URL` or add one of these files to `public/dictionaries/`: `sowpods.txt`, `csw21.txt`, `nwl2023.txt`, `twl06.txt`. If none can be loaded, the app falls back to a small built-in list meant for testing.

## Project layout

```
src/
├── engine/      Game rules: board, scoring, dictionary, game state (no UI or Nostr)
├── nostr/       Relays, signing, encryption, game sync, profiles, threads, zap receipts
├── wallet/      Spark, NWC, and Bitcoin Connect wallets, and the zap flow (NIP-57)
├── components/  React UI
├── hooks/       useNostr, useGame, useWallet, useNotifications, …
├── settings/    Local and Nostr-synced preferences
├── stores/      Small shared stores (notifications)
├── utils/       Achievements, stats, game decay, URL safety
└── scripts/     Dev playgrounds and repair tools
tests/           Vitest tests
```

Built with React 18, TypeScript, Vite, [NDK](https://github.com/nostr-dev-kit/ndk), and nostr-tools. Styling is plain CSS.

## Nostr

### Event kinds

| Kind | NIP | Used for |
|------|-----|----------|
| 0 | NIP-01 | Profiles |
| 1 | NIP-01, NIP-10 | Game threads and move shares |
| 5 | NIP-09 | Deleting games and backups |
| 9734 / 9735 | NIP-57 | Zap requests and receipts |
| 10002 | NIP-65 | Relay lists |
| 13194, 23194, 23195 | NIP-47 | Nostr Wallet Connect |
| 27235 | NIP-98 | Authenticated image uploads (profile pictures) |
| 30078 | NIP-78 | Game state, racks, settings, and wallet backups |
| 30762 | Gamestr | Leaderboard scores |

Game state uses NIP-44 encryption, so your signer needs to support NIP-44.

### Relays

The app reads and writes through your NIP-65 relay list along with these defaults:

- `wss://relay.damus.io`
- `wss://relay.primal.net`
- `wss://nos.lol`
- `wss://relay.snort.social`
- `wss://relay.nostr.net`

Profiles and relay lists are also looked up on indexer relays (purplepag.es, indexer.coracle.social, profiles.nostr1.com, user.kindpag.es). New accounts are offered a starter relay list spread across several open relays.

## Known limitations

- Two players per game.
- The tile bag is part of the shared game state, so a player who reads the decrypted event can see what's left in it.
- No spectator mode or move-by-move replay.

## Contributing

Bug reports and feature requests are welcome in [Issues](https://github.com/dmnyc/wordswithzaps/issues). For pull requests, branch from `main` and make sure `npm run build` and `npm run test:run` pass. [DEVNOTES.md](DEVNOTES.md) covers the game design and implementation details.

## License

MIT. See [LICENSE](LICENSE).

## Author

Created by The Daniel, also behind [Plebs vs. Zombies](https://github.com/dmnyc/plebs-vs-zombies) and [Mutable](https://github.com/dmnyc/mutable).

Vibed with Claude and Codex
