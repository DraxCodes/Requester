# Glossary

The vocabulary this project uses. Use these words in issues, tests, commit messages and
UI copy; do not drift to synonyms the glossary avoids. Terms are added when a concept
actually gets built, not in advance.

## Product

**Requester** — this application. Capitalised when naming the app; the person is
"the requester" (lower case), or better, "the user".

**Library** — the household's catalogue of titles, as it appears in the app. It is not a
folder on disk: a title is in the library because the cache has metadata for it, not
because a file exists.

**Shelf** — the home screen (`/`): the rails, the search that narrows them, and the kind
filter. Still the code name (`src/app/(app)/page.tsx`). The visual surface is the rails, not
a wall.

**Rail** — one horizontal row of posters under a heading, scrolled natively. The visual unit
of the shelf and of browse; never "carousel", "slider" or "wall".

**List** — one TMDB endpoint's titles as the app caches them, in one `shelf` row. A rail
renders one list; a kind filter changes which list the popular rail is backed by.

**Title rail** — one of the three discovery rails at the end of a title page: **More like
this** (TMDB's similar list), **More with …** (the top-billed actor's combined credits) and
**More from …** (the film's director or the series' creator). Each is an ordinary cached
`shelf` row with a parameterised id (`similar:<kind>:<id>` or `person:<id>:cast|crew`), so it
goes stale independently and a dead endpoint costs one rail.

**Kind filter** — All · Films · Series. One per page, in the URL as `?type=`, never a
per-rail control.

**Title** — one film or one series. Identified by `(tmdbId, mediaType)`; never by name.

**mediaType** — `movie` or `tv`. The discriminator that makes `tmdbId` unique.

**Genre** — TMDB's classification of a title, and a browse cut. `src/lib/genres.ts` owns
the catalogue and its slugs, pairing TMDB's two vocabularies where they are honest
counterparts (a film's *Science Fiction* 878 with a series' *Sci-Fi & Fantasy* 10765, under
`sci-fi`). A **genre chip** on a title page links to `/browse?genre=<slug>`; a **genre row**
is a `shelf` row id `genre:<kind>:<id>:<sort>`. The cuts are **popular**, **top-rated**,
**upcoming** (a window opening today; no row prints a date) and **hidden-gems**; a genre page
draws the universal cuts as sibling rails and drops any optional rail that is empty or thin.

**Season** — a calendar collection of the catalogue: Christmas, Halloween, Valentine’s,
Summer. `src/lib/seasons.ts` owns the slugs, UTC date windows and copy. A **season row** is a
`shelf` row id `season:<slug>:<kind>:<cut>`; a seasonal page (`/browse?season=<slug>`) is
live all year, draws its rails only while the window is open and explains the dates when it
is closed. An **in-season preview** is the one optional rail the default `/browse` adds while
a window is open.

**Media cache** — the `media_cache` table: a TMDB payload per `(tmdbId, mediaType)` with
`fetchedAt`. It is a cache, so losing it costs a refetch and nothing else.

**Season cover** — a season's own TMDB `poster_path`. The series page's season grid and the
season header use it. A season with no poster falls back to a typographic `S3` (Specials is `S0`),
never to the series poster: repeating the show's art identifies no season.

**Episode page** — `/browse/tv/{id}/season/{n}/episode/{e}`, rendered from the cached season
payload. A warm season makes zero extra TMDB calls; a cold deep link costs the season route's one.

**Synopsis** — TMDB's per-episode `overview`. The season row shows a word-boundary excerpt; the
episode page shows the whole text, or **"Synopsis not available."** when TMDB has none.

**After-air recheck** — the rule that forces one season refetch when a cached payload predates an
aired episode's air date and that episode has no synopsis, throttled to one attempt per 15 minutes
so a permanently synopsis-less episode cannot cost a call on every visit.

## Configuration

**Setup** — the one-time first-run flow that creates the first admin. Closed forever once
an admin exists; `/setup` returns 404 after that.

**Setup token** — a single-use 64-hex token printed to the container's stdout at boot.
Only its hash is stored, in the `bootstrap` row, so a copy of the database is not a way in.

**bootstrap** — the table holding that single row. Deleted the moment the first admin
exists. "Unconfigured" means a bootstrap row is present.

**Admin** — the role that may create accounts and edit settings. Every other account is
`user`. There is no public sign-up.

**Integration** — one Radarr or Sonarr instance plus its encrypted API key, as a row in
`integration`. Two instances of the same type is two rows, not a migration.

**arr instance** — a Radarr or Sonarr server. The collective term when the type does not
matter.

**secret_enc** — the column holding an integration key encrypted with `ENCRYPTION_KEY`.
The plaintext is never stored and never returned to the browser; the UI sees a masked
value.

**app_setting** — key/value configuration in the database. One row is a secret: the TMDB
credential, stored as a `v1.` AES-GCM payload exactly like `secret_enc` (ADR 0003), so it is
never plaintext here. Everything else in this table is non-secret configuration.

**Instance block** — the last section of `/settings`: the version this build reports
(`APP_VERSION`), the database file the server opened, whether the schema is current, and
whether a newer release exists. Facts about this box, not controls over it.

**Release manifest** — the one JSON document behind `UPDATE_MANIFEST_URL`,
`{"version":"1.5.0"}`. The app reads it, never acts on it, and never fetches anything the
document names.

**Update stamp** — the `update.check` row: the manifest's version, when it was read, and which
URL it belongs to. It never stores a verdict; the comparison against `APP_VERSION` happens at
render, so an upgrade corrects an old stamp.

## Build vocabulary

**Lane** — a vertical slice of the spec, numbered. Lane 1 is browse (TMDB, cache, shelf);
lane 2 is requests and integrations. A schema file names its owning lane so the boundary
is visible in the diff.

**Task** — a unit of work in the spec's implementation plan, e.g. "Task 3 - trusted data".
A task usually spans one or more lanes.

## Workflow vocabulary

Not domain terms, but used in every session: **spec**, **issue**, **council**, **seat**,
**hillclimb**, **rubric**, **floor**, **gate**. `AGENTS.md` and the `workflow-base` skill
define them; do not redefine them here.