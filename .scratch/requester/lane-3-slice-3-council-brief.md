# Council brief — lane 3, slice 3: TV seasons and episodes

**Date:** 2026-11-19 · **Fixed point:** `0e482b0` (`main`, tree clean)
**Repo:** `C:\Users\joelp\code\Requester` · **Seam:** `.opencode/workflow.json`, base `drax-ai-workflow` 0.5.3
**Chair:** `task-orchestrator` on `surplus/deepseek-v4.1-flash-1017`
**Seats:** `plan-architect` (shape), `quality-gatekeeper` (experience), `security-auditor` (risk)

## The question, in one sentence

For a TV title page, **where do seasons and episodes live, when are they fetched, and what is
cached** — without widening lane 2's request from "this series" to "these seasons"?

## Constraints that cannot move

1. **Lane 2 is closed at 8/10.** `seriesAddBody` (`src/server/arr/payload.ts:47`) spreads Sonarr's
   own lookup draft (which already carries Sonarr's seasons and monitoring flags) and sets
   `searchForMissingEpisodes: true`. Season-scoped monitoring is a different slice. Nothing in
   slice 3 may change what the Request chip sends, or imply the person is choosing seasons.
2. **The app is server-first.** The title page is an RSC (`dynamic = "force-dynamic"`). The only
   client island in the app is `src/components/ui/scroll-rail.tsx` (measurement and scroll only).
   A client island is a decision to justify, not a default.
3. **One container, SQLite, $0.** No queue, no worker, no background job for this.
4. **The cache rule is absent-means-keep, empty-means-clear** (`src/server/metadata/cache.ts:118`).
   `hasDetailPayload` (`src/server/metadata/index.ts:233`) is a deliberate mass-refetch boundary:
   `trailers` and `externalIds` are **not** in it, so no cached title refetches just to gain a field.
5. **Evidence is the capture harness**, one run on the standalone build on `:3100`, seeded from
   `scripts/seed.mjs`, widths 375/900 × light/dark. Its TMDB stub answers only `/3/search/multi`;
   title pages are served from seeded `media_cache` rows. **No TV title page is captured today and
   no TV detail fixture exists.**
6. **Floor:** `npm test` (213 tests), `npm run build`, `npm run typecheck`; `perception` rubric,
   target 8, after one clean `npm run capture`.

## Facts on the ground (verified in this tree — do not re-derive)

- `ShelfTitle` (`src/server/metadata/types.ts:41`) has `seasonCount` and `episodeCount`, but **no
  `seasons` list**. The facts line already prints "N seasons" (`page.tsx:82`), so any new surface
  must not restate it.
- `fetchTitleDetail` (`src/server/metadata/tmdb.ts:405`) calls `/{mediaType}/{id}` with
  `append_to_response: "credits,external_ids,videos"`. TMDB's **base `/tv/{id}` response already
  includes a `seasons` array** (`season_number`, `name`, `episode_count`, `air_date`,
  `poster_path`, `overview`) at no extra call.
- **Episodes are a different endpoint**: `/tv/{id}/season/{n}`, one call per season. There is no
  bulk episode endpoint. TMDB also supports `append_to_response=season/1,season/2,…`, which is one
  HTTP call but a payload that grows with every season.
- The title page renders `CastRail` then `TrailerSection` below the article, then a stale note.
- `media_cache` is keyed by `(tmdb_id, media_type)` and holds one JSON payload with a 6-hour TTL.
  There is no second cache table for metadata.
- `src/app/(app)/browse/[mediaType]/[tmdbId]/page.tsx` is the only title route. `mediaType` is a
  dynamic segment, so a literal `tv` segment beneath `browse` would coexist with it.
- The seed's TV fixtures (`THE CHOSEN`, `ONE PIECE`, …) carry card fields only: no detail payload,
  no seasons, no cast.
- Sonarr knows episodes (`src/server/arr/sonarr.ts:116` counts episode files) but only after a
  request; it is not a metadata source for browsing.

## Non-goals (do not smuggle these in)

Playback or streams; episode stills as a second image surface unless argued; season-scoped
requests or per-season monitoring UI; a Sonarr-driven episode list; new dependencies; a background
job; changing lane 2's chip copy or the arr body; touching the trailer, cast rail or browse rails.

## Trade-off rows each seat must take a position on

| # | Trade | Options on the table |
| --- | --- | --- |
| **R1** | Where seasons live | **A** inline on the title page, accordion per season · **B** a dedicated route `/browse/tv/[tmdbId]/season/[n]` · **C** inline season list that links to the season route (hybrid) · **D** inline, all episodes listed flat under a season heading |
| **R2** | When episodes are fetched | **A** server render of the whole title page, every season · **B** server render, latest season only, others on demand · **C** a client island that fetches on open · **D** server render of one season on the season route |
| **R3** | Cache shape | **A** `seasons` joins the title payload (free), episodes join it too · **B** `seasons` in the title payload, episodes in a new keyed cache row with their own TTL · **C** a new SQLite table for episodes · **D** no episode cache — fetch on every view |
| **R4** | Episode density | **A** number, title, air date, runtime, overview · **B** number, title, air date, runtime only · **C** number, title only, overview on the season page · **D** a table (spreadsheet) |
| **R5** | Specials, unaired, long seasons | **A** season 0 hidden · **B** season 0 shown, labelled Specials · **C** unaired episodes shown muted with their date · **D** unaired hidden; seasons capped at N |
| **R6** | States and copy | Empty season, TMDB failure, stale cache, series with no seasons, single-season series (does it get a heading at all?) |
| **R7** | Request boundary | Does seeing seasons change the chip's promise? **A** no change, and the copy says so · **B** the chip names the scope ("the whole series") · **C** a note under the seasons explaining that a request covers all of them |

## Evidence that would settle it

One clean `npm run capture` proving: the season surface exists on a seeded TV title at 375 and 900
in both themes with no page overflow; the episode list is correct for a seeded season; the states
above are photographed; keyboard reach and focus rings; and no upstream call is made before it is
needed. Then `perception` at 8 on the shots.

## Seat brief

Read-only. Return **at most 400 words**: your position on R1–R7 (a letter each, one line of why),
the shape you would build, its cost and its worst failure mode, and **what would change your mind**.
Experience seat: also draft the experience thesis (the 3-second read, the first-run path, the copy
voice, one moment that should feel good, the friction to avoid) in observable terms. No code, no
implementation plan, no scoring — no artifact exists yet.