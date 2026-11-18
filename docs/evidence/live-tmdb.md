# Live TMDB evidence

Task 3's live half: a real `docker compose up`, a credential saved through the shipped Settings
screen, and a poster wall sourced from TMDB's trending list through `/api/img`.

Run 2026-11-18 against the tree at `c29def8`. The record exists because task 3 shipped with this
half **unverified**: [issues/03-gate-followups.md](../../.scratch/requester/issues/03-gate-followups.md)
carried it as evidence debt.

## Why this is not `npm run capture`

`scripts/capture.mjs` asserts *"/ while unconfigured redirects to /setup"* and photographs the
empty state **before** it seeds fixtures. Handing it a live credential would make `/` fetch
trending and break its own first assertion, so the live proof is a separate run with its own
script: [scripts/live-tmdb.mjs](../../scripts/live-tmdb.mjs). That script is **not** wired into
`verify.capture`; it is run by hand against a disposable instance.

## How it ran

The evidence stack is the real `compose.yaml` service with three values changed — host port
`3010`, `BASE_URL=http://localhost:3010`, and a throwaway data directory — so the container on
`:3000` and the host database were untouched **during the run**. Same image, same entrypoint,
same posture.

```powershell
docker compose -f <temp>/evidence-compose.yaml build          # requester:local
docker compose -f <temp>/evidence-compose.yaml up -d --no-build
docker logs requester-evidence | Out-File <temp>\evidence-logs.txt
node scripts/live-tmdb.mjs `
  --base http://localhost:3010 `
  --secret-file <file holding a TMDB v4 token> `
  --logs-file <temp>\evidence-logs.txt `
  --password-out <temp>\evidence-admin.txt
```

Posture, from `docker inspect` while the run was up:

| Fact | Value |
| --- | --- |
| `User` | `1001:1001` |
| `ReadonlyRootfs` | `true` |
| `CapDrop` | `[ALL]` |
| `SecurityOpt` | `[no-new-privileges:true]` |
| `/data` mount | `data/evidence-live` → `/data` (rw bind) |
| Image | `sha256:81859b2…`, identical to the locally built `requester:local` |
| `NODE_ENV` | `production` |

The script walks the real first-run path: `GET /` unconfigured → `/setup`, the token read from the
log the server actually printed, then the TMDB key pasted into the real Settings form.

## Results — 12/12

Machine-readable run log: [live-tmdb-run.json](./live-tmdb-run.json), written by the script.

| Result | Assertion | Detail |
| --- | --- | --- |
| PASS | `/` while unconfigured redirects to `/setup` | `/setup` |
| PASS | setup signs the new admin in and lands on the shelf | `/` |
| PASS | a fresh container shelf is empty before a key exists | 0 posters |
| PASS | the key saves through the Settings action | — |
| PASS | the key comes back masked to its last four | `••••` + 4 |
| PASS | the plaintext key is nowhere on the Settings page | — |
| PASS | the credential shape was detected, not guessed | "v4 read access token" |
| PASS | the wall shows at least 12 posters | 20 posters |
| PASS | every poster loaded through the app's proxy | 20/20 |
| PASS | every poster sits in a 2:3 box | 20 boxes |
| PASS | the shelf names its source in copy | "Popular on TMDB this week." |
| PASS | none of the titles come from the capture fixtures | 20 titles, 0 fixtures |

The titles are that day's `/trending/all/week` with `language=en-GB`, none in `SHELF_FIXTURES`:
The Odyssey, The Lord of the Rings: The Rings of Power, Avengers: Doomsday, The Hunger Games:
Sunrise on the Reaping, VisionQuest, The Body, Other Mommy, The Beast, 12 12 12, Resident Evil,
Ebenezer, Godzilla Minus Zero, Spider-Man: Brand New Day, Heart of the Beast, Never Surrender,
Guarding Stars, Sunshine through the Rain, Madden, MobLand, Jimmy Kimmel Live!

The proxy and box claims are measured from the DOM, not read off the screenshot: each card's
`img.currentSrc` pathname starts with `/api/img/`, and each image's box is within 0.01 of 2:3.

## Secrets, measured

| Check | Result |
| --- | --- |
| `app_setting.tmdb.credential` | 361 characters of ciphertext, no plaintext column |
| Credential bytes (236) in `requester.db` | **absent** |
| Credential bytes in `requester.db-wal` | **absent** |
| Credential in the container log | **absent** |
| `shelf` rows | 1 (`trending-week`) |
| `media_cache` rows | 20 |
| Applied migrations | 2 |

That covers both halves of evidence item 14 for the TMDB credential: no plaintext at rest, and no
key in a log line.

## Artefacts

- [shelf-live-375-dark.png](./shelf-live-375-dark.png) — the wall at 375
- [shelf-live-900-dark.png](./shelf-live-900-dark.png) — the wall at 900
- [settings-live-900-dark.png](./settings-live-900-dark.png) — the masked key and the saved message
- [live-tmdb-run.json](./live-tmdb-run.json) — the 12 assertions, the card titles and the 2:3 boxes

## Not covered

- **Dark theme only.** `capture.mjs` remains the light/dark evidence for the empty state, the wall
  and `/settings`; this run adds the live-source claim, not a second theme pass.
- **No real Radarr or Sonarr.** The connection test's plain-language behaviour is still proven by
  `capture.mjs` against a stub, not against a running instance.
- **Not part of `verify.capture`.** The script runs by hand, against a disposable instance. A
  `--live` mode in the harness would make the seam's own command cover it.

## What cost time

Waiting for the **first** `[role="status"], [role="alert"]` element after clicking Save returns
too early: in one run the matched node was empty while the server action was still in flight, and
the page was then navigated before the credential had been committed, so `/` rendered
"connect TMDB" with the key already in the database. An idle `/settings` has **no** such node
(measured), and the action's sentence appears about 125 ms after the click. Wait for the success
sentence or the mask itself, never for the existence of the role. The same trap is recorded in
`docs/notes/capture-harness.md`.