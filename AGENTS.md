# Repository Guidelines

## Versioning & Build Numbers

- Every new PR MUST increment the SemVer build metadata in `package.json` and `package-lock.json` (e.g. `1.13.0` → `1.13.0+1` → `1.13.0+2`).
- Run `npm run bump:build` once per PR before opening or merging it.
- When cutting a new `major.minor.patch` release (e.g. `1.14.0`), reset/omit the `+N` suffix; the next PR after that starts at `+1`.
- `vite.config.ts` injects `package.json`'s `version` into `VITE_APP_VERSION`, so the updated build number automatically appears in `LoginScreen` and `AboutModal`.

## Layout

- Never squash text into narrow side-by-side columns where it wraps every word or two. If each column can't hold its text in one or two comfortable lines at 320px wide, cut the text, or stack the items as full-width rows.
- Names and labels never wrap. Check any new row of columns at 320px and 390px with the longest real text and the largest number of items before showing it.
