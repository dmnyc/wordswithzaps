# Vendored code

## `nspam.js`

Copied unchanged from Sidecar's `nspam.js` (first-party, MIT): a port of the
[nspam](https://huggingface.co/barrydeen/nspam) reply-spam model's feature
pipeline, bit-exact against the model's own reference cases. Keep it a plain
copy so it can be re-synced from Sidecar; `tests/nostr/nspam.test.ts` runs it
against those reference cases (`tests/fixtures/nspam/`).

The model it reads, `public/models/nspam.bin`, is nspam v2.4 (MIT), 500
LightGBM trees plus an isotonic calibration table, repacked by Sidecar's
`scripts/build-nspam-model.py`.

| File | SHA-256 |
|---|---|
| `public/models/nspam.bin` | `67e3f69c5bcde9e5ec14d68382665aa3f5d72b6deed8d9235dd2d110e7b642c8` |

The app loads the module and the model only when there is a stranger's reply
to judge, and fails open: with no model, nothing is marked as spam.
