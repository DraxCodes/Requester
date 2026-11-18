# Live TMDB evidence

Task 3's live half: a real `docker compose up`, a credential saved through the shipped Settings
screen, and a poster wall sourced from TMDB's trending list through `/api/img`.

Run 2026-11-18 against the tree at `c29def8` (the image was built from the working tree before
this note and the three screenshots were committed together). The record exists because task 3
shipped with this half **unverified**: [issues/03-gate-followups.md](../../.scratch/requester/issues/03-gate-followups.md)
carried it as evidence debt.

## Why this is not `npm run capture`

`scripts/capture.mjs` asserts *"/ while unconfigured redirects to /setup"* and photographs the
empty state **before** it seeds fixtures. Handing it a live credential would make `/` fetch
trending and break its own first assertion, so the live proof is a separate run. There is no
`capture --live` mode yet; that is the durable follow-up named at the bottom.

## How it ran

The evidence stack is the real `compose.yaml` service with three values changed — host port
`3010`, `BASE_URL=http://localhost:3010`, and a throwaway data directory — so the container on
`:3000` and the host database were never touched. Same image, same read-only rootfs, same
entrypoint.

```powershell
docker compose -f <temp>/evidence-compose.yaml build          # requester:local, exit 0
docker compose -f <temp>/evidence-compose.yaml up -d --no-build
# setup token read from `docker logs requester-evidence` (rotates per boot)
```

The browser run then, in one pass:

1. `GET /` unconfigured → `/setup`.
2. Completed the setup form with the token from the boot log; landed signed in on `/`.
3. Confirmed the fresh shelf was empty and said "connect TMDB".
4. Saved a TMDB **v4 read access token** through `/settings`, pasting it into the real form.
5. Waited for the action's success sentence and the revalidated mask.
6. Reloaded `/` and waited for every poster to finish loading through the proxy.

## Results — 11/11

| Result | Assertion | Detail |
| --- | --- | --- |
| PASS | `/` while unconfigured redirects to `/setup` | `/setup` |
| PASS | setup signs the new admin in and lands on the shelf | `/` |
| PASS | a fresh container shelf is empty before a key exists | 0 posters |
| PASS | the key saves through the Settings action | — |
| PASS | the key comes back masked to its last four | `••••KBCY` |
| PASS | the plaintext key is nowhere on the Settings page | — |
| PASS | the credential shape was detected, not guessed | "v4 read access token" |
| PASS | the wall shows at least 12 posters | 20 posters |
| PASS | every poster loaded through the app's proxy | 20/20 |
| PASS | the shelf names its source in copy | "Popular on TMDB this week." |
| PASS | the titles are TMDB trending, not the seed fixtures | 19 non-fixture titles |

The wall's titles are that day's `/trending/all/week` with `language=en-GB`, none of them in
`SHELF_FIXTURES`: The Odyssey, The Lord of the Rings: The Rings of Power, Avengers: Doomsday,
The Hunger Games: Sunrise on the Reaping, VisionQuest, The Body, Other Mommy, The Beast,
12 12 12, Resident Evil, Ebenezer, Godzilla Minus Zero, Spider-Man: Brand New Day, Heart of the
Beast, Never Surrender, Guarding Stars, Sunshine through the Rain, Madden, MobLand, Jimmy
Kimmel Live!

Database, read from the disposable volume after the run:

- `app_setting` holds `tmdb.credential` — **361 bytes of ciphertext**, no plaintext column.
- `shelf` has one row, `trending-week`, written when the fetch succeeded.
- `media_cache` has **20** rows, one per poster.
- Byte-searching `requester.db` **and** its `-wal` for the credential: **not present**. The
  "no plaintext key in the DB file" claim now holds for the TMDB credential, not only for
  integration keys.

## Artefacts

- [shelf-live-375-dark.png](./shelf-live-375-dark.png) — the wall at 375
- [shelf-live-900-dark.png](./shelf-live-900-dark.png) — the wall at 900
- [settings-live-900-dark.png](./settings-live-900-dark.png) — the masked key and the saved message

## Not covered

- **Still dark theme only.** `capture.mjs` remains the light/dark evidence for the empty state,
  the wall and `/settings`; this run adds the live-source claim, not a second theme pass.
- **No real Radarr or Sonarr.** The connection test's plain-language behaviour is still proven
  by `capture.mjs` against a stub, not against a running instance.
- **No durable command.** The browser run was a throwaway script; nothing in the repo can
  reproduce it yet. A `capture.mjs --live` mode that skips the unconfigured assertions when a
  credential is present is the way to make this evidence reproducible rather than observed once.

## What cost time

Waiting for the **first** `[role="status"], [role="alert"]` element after clicking Save returns
too early: in one run the matched node was empty while the server action was still in flight, and
the page was then navigated before the credential had been committed, so `/` rendered
"connect TMDB" with the key already in the database. An idle `/settings` has **no** such node
(measured), and the action's sentence appears about 125 ms after the click. Wait for the success
sentence or the mask itself, never for the existence of the role.