# Words With Zaps

A crossword game for two on Nostr, with Bitcoin Lightning zaps. Play a friend, or the computer.

**Play at [wordswithzaps.top](https://wordswithzaps.top)**

Words With Zaps has no game server and no accounts. Games live on Nostr relays as encrypted events, you sign in with your Nostr key, and you can zap your opponent after each move.

## How to play

1. Sign in with a Nostr signer, or tap **Create an account** if you're new to Nostr.
2. Start a new game: pick a suggested opponent, search by name or npub, invite a friend with a link or QR code, or play the computer.
3. Take turns placing tiles. Tap a tile and then a square, or drag it there. After two tiles, tap the outlined square to add the next tile from the left of your rack. You can arrange your rack while you wait for your turn.
4. After each move you can zap your opponent, post to the game's public thread, or both.

Each game is checked on your device and published to relays, and both players stay in sync from there.

### Rules

Words With Zaps has its own board and scoring. It isn't a Scrabble clone. Like bitcoin, scoring is volatile on purpose, so expect bigger swings than in an ordinary crossword game.

- **Board:** 15×15 with Double Letter (DL), Quadruple Letter (QL), and Double Word (DW) squares. There are no triple squares.
- **Zap squares:** the four corners and the center are worth **+21** for each word that uses a newly placed tile on one. The first word must cover the center.
- **Zapathon:** use all 7 tiles in one move for **+42**.
- **Bonus words:** Bitcoin and Nostr words (BITCOIN, HODL, LIGHTNING, NOSTR, ZAP, and more) score **double**.
- **Each turn:** play a word, swap tiles, pass, or resign. Stuck? Spend a turn on Suggest a square, and a square where a word fits will glow on your next one. You get 3 per game, never two turns in a row.

The full rules are in the app: tap the rules button next to the score during a game.

## Features

- **Encrypted games:** game state is encrypted between the two players with NIP-44, and your rack is encrypted to yourself.
- **Zaps:** zap your opponent after a move or nudge them when it's their turn, with an optional message.
- **Computer play:** practice against three computer opponents, from easy to hard. No zaps or wallet needed. The app counts your completed games and how many tries your first win took.
- **Prize tiles:** earn collectible tiles for wins, big words, bonus words, and more. Many have levels, and games you've already played count. You can post a new one to Nostr.
- **Sounds:** generated sound effects for tiles, turns, zaps, and wins. Turn them off in the menu.
- **Suggested opponents:** the lobby suggests people you've played and others who play.
- **Game threads:** each game can have a public thread on Nostr. Moves are shared as replies, with a snapshot of the board if you add one, and the players' zaps show between the posts. You can reply, react, repost, quote, and zap without leaving the game. Replies can carry up to four images with alt text; location data is removed, and nothing uploads until you post. When a game ends, the winner's card goes out as a post of its own, or in the thread if you prefer.
- **Drafts:** a reply you haven't sent is saved on your device, pictures included.
- **Fast sign-up:** pick a name and a picture (a letter tile, a photo cropped on your device, or a GIF), save your key, and turn on zaps with one button. Anonymous players skip all of it.
- **Invites:** share a personal link or QR code to play a friend, even one who isn't on Nostr yet. Get yours at [wordswithzaps.top/with](https://wordswithzaps.top/with).
- **Notifications:** zaps and thread replies from all your games, with quick replies, reactions, and zaps.
- **Spam and mutes:** likely spam from strangers is collapsed with its links turned off, in game threads and notifications. It's checked on your device. Your Nostr mute list applies in both places.
- **Lobby:** see your active and finished games. New ones glow until you open them. Games idle for weeks fade, and after 14 days you can declare a game abandoned.
- **Move history:** every turn with its words and points.
- **Achievements:** Zapathon, Zap Square, Double Word, and High Score.
- **Player profiles:** open any player's profile to zap, follow, or mute them, or copy their npub.
- **Follow each other:** open a game with someone you don't follow and you're asked once if you'd like to. They're asked about you too.
- **Leaderboard:** final scores can be published to the [Gamestr](https://gamestr.io) leaderboard, with the prize tiles you've earned.
- **Report an issue:** send a bug or an idea from the menu, with a screenshot if you like. You're anonymous unless you choose to include your npub.
- **Mobile:** pinch or double-tap to zoom the board, and drag tiles with your finger. When the squares are small, the board zooms in while you drag.
- **Profile and follows recovery:** if another app overwrote your profile or follow list, Edit Profile can look for older versions on relays, show what would change, and restore the one you pick. It uses [Lazarus](https://github.com/dmnyc/lazarus).
- **Stealth mode:** a near-black, almost colorless look with no animations, for playing where a bright screen would stand out. Switch it in the menu, or press **S**.
- **Settings sync:** preferences are stored on Nostr, so they follow you between devices.

## Sign-in

### New to Nostr

**Create an account** sets up a Nostr key for you in three steps: a short explanation of what the key is, a display name, and a backup. Before you play, save your key in at least one way:

- **Backup sheet:** a printable PDF with your secret key (`nsec`) and a QR code for signing in again.
- **Copy:** copy the key to a password manager. The clipboard is cleared after a minute.
- **Encrypted sheet:** the same sheet with an `ncryptsec` (NIP-49), which needs a password to unlock.

The app picks a few relays for your new account, and you can change them before you start. To back up later, open the menu and choose **Settings**, then **Back up your key**. It makes the same sheets, and can show your key as a QR code to scan with another device. If your key is in an extension or signer app, you can enter it there to make a sheet; it's checked against your account and not kept. Disconnecting removes a key saved in the browser, so the app offers a backup first.

### Already on Nostr

- **Browser extension (NIP-07):** [Sidecar](https://sidecar.top), Alby, or any NIP-07 signer.
- **Signer app (NIP-46):** scan a `nostrconnect://` QR code or paste a bunker URL from Amber, Primal, or another remote signer.
- **Sign in with key or backup:** paste an `nsec`, or an `ncryptsec` with its password. You can also scan the QR code on a backup sheet with your camera, or choose a photo of the sheet or the PDF itself. Keys are read on your device and never uploaded.

## Wallets

A wallet is optional. You need one to send zaps.

- **Spark wallet:** a self-custodial Lightning wallet that runs in the browser through the [Breez SDK](https://breez.technology). It can send, receive, show history, and hold a USDB stable balance. You can claim an `@breez.tips` Lightning address and publish it to your profile in one step, or keep one that already pays the wallet. Its recovery phrase is backed up to Nostr, encrypted to your own key with NIP-44. You can also import a Spark wallet from Primal, Wallet of Satoshi, Blitz, and other apps with its recovery phrase.
- **NWC wallet:** connect any Nostr Wallet Connect (NIP-47) wallet with a connection string. The connection string can be backed up to Nostr the same way. New to Lightning? There's a quick start with [Rizful](https://rizful.com), a hosted wallet.
- **Bitcoin Connect:** connect an external wallet through [Bitcoin Connect](https://bitcoin-connect.com).

You can keep one Spark wallet and one NWC wallet and switch between them in Wallet Settings. When you switch, the app offers to update the Lightning address on your profile. Other players can only zap you once an address is on your profile, so the app reminds you until it is.

The balance shows in sats, or in US dollars, euros, pounds, yen, yuan, Swiss francs, Brazilian reais, or Canadian or Australian dollars. Rates come from [yadio.io](https://yadio.io), or Coinbase if that doesn't answer, and are only requested once you pick a currency. Zaps and payments are always in sats.

## Development

Requires Node.js 18 or newer.

```bash
npm install
npm run dev        # start the dev server
npm run build      # typecheck and build
npm run test:run   # run the tests once (npm test watches)
npm run lint
```

### Previews

Vercel previews use the real relays, so anything posted from one is public. The one difference from the live site is that nudges have no waiting time (`src/settings/previewRules.ts`).

### Issue reports

`/api/bug-report` emails reports through [Resend](https://resend.com). It needs these environment variables in Vercel, and answers 503 without the first two:

- `RESEND_API_KEY`: a key that can send email.
- `BUG_REPORTS_TO`: where reports go.
- `BUG_REPORTS_FROM`: the sender, on a domain verified in Resend. Without it, Resend's test sender is used, which only reaches the account's own address.

### Dev playgrounds

The dev server has pages that render real components with fake data. They're left out of production builds. Vercel previews include `/?demo=motion` and the animation buttons in the dev tools.

- `/?demo=motion`: animations, toasts, the zap animation, and the victory and Zapathon celebrations.
- `/?demo=notifications`: the notifications panel with sample zaps and posts. Add `&open=1` to open it on load.
- `/?demo=drag`: the board and rack with sample tiles, for trying mouse and touch drags.
- `/?demo=layout`: the game screen layout and board scaling.
- `/?demo=movecard`: the board snapshot attached to move posts.
- `/?demo=composer`: the reply composer and its mentions.
- `/?demo=prizetiles`: the prize tiles page with a made-up history.
- `/?demo=sounds`: every sound effect.

### Dictionary

The app uses `src/dictionaries/wwzwords1.txt`, a word list with game-specific additions like NOSTR, PUBKEY, and ZAP.

To use a different list, replace that file. The app keeps trying until the list loads.

## Project layout

```
src/
├── engine/      Game rules: board, scoring, dictionary, game state (no UI or Nostr)
├── nostr/       Relays, signing, encryption, game sync, profiles, threads, zap receipts
├── wallet/      Spark, NWC, and Bitcoin Connect wallets, and the zap flow (NIP-57)
├── practice/    Computer play: opponents and saved games
├── prizes/      Prize tiles: the catalog, what earns them, and the ledger
├── sounds/      Generated sound effects
├── components/  React UI
├── hooks/       useNostr, useGame, useWallet, useNotifications, …
├── settings/    Local and Nostr-synced preferences
├── stores/      Small shared stores (notifications, moderation, games list)
├── utils/       Achievements, stats, game decay, URL safety, key backup sheets and QR reading
└── scripts/     Dev playgrounds and repair tools
tests/           Vitest tests
```

Built with React 18, TypeScript, Vite, [NDK](https://github.com/nostr-dev-kit/ndk), and nostr-tools. Styling is plain CSS.

## Nostr

### Event kinds

| Kind | NIP | Used for |
|------|-----|----------|
| 0 | NIP-01 | Profiles |
| 1 | NIP-01, NIP-10 | Challenges, moves, nudges, and winner's cards |
| 3 | NIP-02 | Follow list |
| 5 | NIP-09 | Deleting games and backups |
| 6, 16 | NIP-18 | Reposts of posts and of comments |
| 7 | NIP-25 | Reactions |
| 1111 | NIP-22 | Comments in game threads (see [Game threads](#game-threads)) |
| 9734 / 9735 | NIP-57 | Zap requests and receipts |
| 10000 | NIP-51 | Mute list |
| 10002 | NIP-65 | Relay lists |
| 13194, 23194, 23195 | NIP-47 | Nostr Wallet Connect |
| 24242 | Blossom | Authorizing board snapshot uploads |
| 27235 | NIP-98 | Authenticated image uploads (profile pictures) |
| 30078 | NIP-78 | Game state, racks, settings, and wallet backups |
| 30762 | Gamestr | Leaderboard scores |

Game state uses NIP-44 encryption, so your signer needs to support NIP-44.

### Game threads

A game's thread starts with its first public post, usually the challenge. That's always a kind 1 post, so it shows in people's feeds and names the game in an `a` tag.

Kind 1 replies also show in many apps' feeds, and a long game makes a lot of them. NIP-22 comments (kind 1111) stay with the post they're about, so since 2.0 new games post their moves as comments.

The app reads both kinds everywhere: threads, notifications, and link previews. If you answer a comment, your reply is a comment too, because a kind 1 post can't answer one.

| Post | Kind | Answers |
|------|------|---------|
| Challenge, or whatever is posted first | 1 | – |
| Moves and chat | 1111 | The latest comment, the one you reply to, or the challenge |
| Nudge | 1 | The challenge |
| Reply to a nudge | 1 | The nudge |
| Winner's card, on its own (default) | 1 | – |
| Winner's card, in the thread | 1111 | The last move |

- **A game keeps the rule it started with.** New games carry a marker (`meta.comments` in the game state). Games from before 2.0 don't have it, and stay on kind 1 until they end.
- **Moves skip nudges.** A nudge is a kind 1 reply, so it alerts people in every app, but no move ever answers one.
- **Missing posts:** a comment names both the thread and the post it answers, so any move that loads is enough to continue the thread. If the last one can't be found, the next move answers the latest one that can.
- **No thread found:** if enough relays answer and none has a thread, the next post starts one. If too few answer to be sure, the app asks whether to try again or post as new.

A comment names its game in a `q` tag. Its `a` tag would mean the post it answers.

In the app, a thread is always listed by time, whatever kinds its posts are.

### Relays

The app follows the outbox model. After you sign in, it connects to the relays in your NIP-65 relay list.

Each game uses a short list of up to 9 relays: the first three defaults below, plus up to three from each player's relay list. Relays both players use come first, and relays that only hold profiles or refuse your moves are skipped. If a game isn't on that list, or a move isn't accepted there, the app falls back to every relay it knows. **Rebroadcast Game** in the Relays menu sends the latest move to all of them.

The defaults:

- `wss://relay.damus.io`
- `wss://relay.primal.net`
- `wss://nos.lol`
- `wss://relay.snort.social`
- `wss://relay.nostr.net`

Profiles and relay lists are looked up on indexer relays (purplepag.es, indexer.coracle.social, profiles.nostr1.com, user.kindpag.es). New relay lists are published there too, so other apps can find them.

**Starter relays.** A new account gets a relay list of three relays from a pool of open, free relays. The pick is based on your public key, so new players are spread across the network instead of all landing on the largest relays. Large relays can be chosen, but they're never picked by default. If your account has no relay list, the Relays menu offers to publish the same starter list. You can choose 2 to 4 relays.

## Known limitations

- Two players per game.
- The tile bag is part of the shared game state, so a player who reads the decrypted event can see what's left in it.
- No spectator mode or move-by-move replay.
- Spam is only filtered in Words With Zaps. Other Nostr apps still show it in the same thread.

## Contributing

Found a bug or have an idea? Open the menu in the app and choose **Report an issue**. For pull requests, branch from `main` and make sure `npm run build` and `npm run test:run` pass. [DEVNOTES.md](DEVNOTES.md) covers the game design and implementation details.

## Credits

Words With Zaps includes work by others. Thank you to:

- **Nostr ostrich ("nostrich")** on post snapshots for Nostr words: designed by [SovrynMatt](https://github.com/SovrynMatt/Nostr-Website-Button-Design), who released it free to use. The path comes from the copy in Primal's web app.
- **Word list:** `wwzwords1.txt` is the public-domain ENABLE word list, plus newer everyday words (EMAIL, PODCAST, MIC) and words added for this game (NOSTR, PUBKEY and others). Slurs with no ordinary meaning are left out.
- **Spam filter:** the [nspam](https://huggingface.co/barrydeen/nspam) reply-spam model by Barry Deen (MIT), run with the feature pipeline from [Sidecar](https://github.com/dmnyc/sidecar). See [src/vendor/README.md](src/vendor/README.md).
- **Emoji picker:** the emoji table and search come from [Sidecar](https://github.com/dmnyc/sidecar). Its data is built from [unicode-emoji-json](https://github.com/muan/unicode-emoji-json) (MIT) and [Emojibase](https://github.com/milesj/emojibase) (MIT), whose keywords are Unicode CLDR annotations ([Unicode License](https://www.unicode.org/license.txt)).
- **Composer and key scanner:** the mention editor and the backup-sheet QR scanner are adapted from [Sidecar](https://github.com/dmnyc/sidecar).
- **Icons:** [Tabler Icons](https://tabler.io/icons) (MIT), through react-icons.
- **Fonts:** [Space Grotesk](https://fonts.google.com/specimen/Space+Grotesk) by Florian Karsten and [IBM Plex Sans](https://fonts.google.com/specimen/IBM+Plex+Sans) by IBM, both under the SIL Open Font License, served by Google Fonts.

The art direction, colors and the sources of all symbols are in [docs/STYLE_GUIDE.md](docs/STYLE_GUIDE.md).

## License

MIT. See [LICENSE](LICENSE).

## Author

Created by The Daniel, also behind [Plebs vs. Zombies](https://github.com/dmnyc/plebs-vs-zombies) and [Mutable](https://github.com/dmnyc/mutable).

Vibed with Claude and Codex
