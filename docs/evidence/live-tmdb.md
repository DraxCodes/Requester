# Live TMDB evidence

The live half of the shelf and browse evidence: a real `docker compose up`, a credential saved
through the shipped Settings screen, a poster wall sourced from TMDB's trending list through
`/api/img`, and — since lane 1 — three browse rows, a catalogue search and a title page the same
way.

Run 2026-11-18 against the tree at `f38e87d` (the shelf half first ran at `c29def8`). It has been
re-run twice since the first pass: once after the gate's copy fix and once after the review's
harness fix, so the shots show the shipped composition rather than the first draft, and the last
run used the shared `settleImages` rather than the weaker copy the live script used to carry.

The record exists because task 3 shipped with the shelf half **unverified**:
[issues/03-gate-followups.md](../../.scratch/requester/issues/03-gate-followups.md) carried it as
evidence debt.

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

## Results — 24/24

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
| PASS | browse names three rows | Popular this week / Films in cinemas soon / Airing this week |
| PASS | every live row brought its own titles | 20 / 12 / 12 |
| PASS | every live browse poster sits in a 2:3 box | 44 boxes |
| PASS | a live browse page is not the unconfigured state | — |
| PASS | a live search names the query it ran | Results for “dune” |
| PASS | a live search returned titles and a page count | 12 titles, Page 1 of 66 |
| PASS | every live search result links to a title page | `/browse/movie/438631` |
| PASS | every live search poster sits in a 2:3 box | 12 boxes |
| PASS | the clicked result opened that title's own page | Dune — `/browse/movie/438631` |
| PASS | a live title page names a kind and a year | 2021·Film·2h 35m·Released·7.8/10 |
| PASS | a live title page carried TMDB's genres and an overview | 2 genres, 447 chars |
| PASS | a live title page's poster holds 2:3 | 0.667 |

The browse pass is what the stub in `capture.mjs` cannot prove: `/movie/upcoming` and
`/tv/on_the_air` really do return list-shaped payloads without `media_type`, `append_to_response=credits`
really does carry cast on a real title, and page 1 of a 66-page search really renders as the URL
says. The rows came back 20 / 12 / 12 — the two date-sorted endpoints include entries with no
poster, which the card filter drops rather than rendering an empty box.

The detail pass opens the title the way a person does: click the first search result, then assert
that the page it lands on is *that* title (`Dune`), which is the assertion a hard-coded URL cannot
make.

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
| `shelf` rows | 3 (`trending-week`, `films-upcoming`, `series-on-air`) |
| `media_cache` rows | 45 |
| Applied migrations | 2 |

That covers both halves of evidence item 14 for the TMDB credential: no plaintext at rest, and no
key in a log line.

## Artefacts

- [shelf-live-375-dark.png](./shelf-live-375-dark.png) — the wall at 375
- [shelf-live-900-dark.png](./shelf-live-900-dark.png) — the wall at 900
- [browse-live-375-dark.png](./browse-live-375-dark.png) — the three live rows at 375
- [browse-live-900-dark.png](./browse-live-900-dark.png) — the three live rows at 900
- [search-live-375-dark.png](./search-live-375-dark.png) — real search results for "dune"
- [title-live-375-dark.png](./title-live-375-dark.png) — the title page the first result opened
- [title-live-900-dark.png](./title-live-900-dark.png) — the same page at 900
- [settings-live-900-dark.png](./settings-live-900-dark.png) — the masked key and the saved message
- [live-tmdb-run.json](./live-tmdb-run.json) — the 24 assertions, the card titles and the 2:3 boxes

## Not covered

- **Dark theme only.** `capture.mjs` remains the light/dark evidence for the empty state, the wall,
  `/browse`, a title page and `/settings`; this run adds the live-source claim, not a second theme
  pass.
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