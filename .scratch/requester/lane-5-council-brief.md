# Council brief — shows, seasons and episodes

**Date:** 2026-11-22
**Fixed point:** `main` at `e160fa8` (lanes 1–4 shipped; tests 277, build green, capture 279/279).
**Convened because** three triggers hold: new user-facing surfaces (season covers, episode pages),
it crosses the metadata/cache seam, and more than one design is credible.

## The question

How should a series page present its seasons, and how should a season and an episode present
themselves, so the pages carry their own art and every episode shows a banner and a synopsis —
without costing more TMDB calls, breaking the cache, or touching the request path?

## What the user asked for, in their words

- The season page for a TV show "looks a little sparse"; "the API should be able to offer season
  specific art and banners"; "appropriate cover art should be added for seasons"; redesigning how
  seasons are displayed on a TV show page is fine.
- The episode view is "also a little sparse"; "we should at-least use banners on that episode
  pages"; "each episode should also have its synopsis displayed where available".
- Some episodes have no synopsis at release, or only after air: "it should simply say 'not
  available'", and "where a synopsis isn't available we should check for a synopsis becoming
  available after the episode has aired."

## What exists today (read these before proposing)

- `src/app/(app)/browse/[mediaType]/[tmdbId]/page.tsx` — one series: poster, facts, request chip,
  overview, cast rail, **`SeasonList`**, trailers. `max-w-5xl`.
- `src/components/title/season-list.tsx` — seasons as **text rows** (name + "8 episodes · 2019"),
  one link each. Four or fewer = one column, more = two columns.
- `src/app/(app)/browse/[mediaType]/[tmdbId]/season/[seasonNumber]/page.tsx` — the season page:
  back link naming the series, `h1` season name, count line, season overview, then **episode
  rows** (number, name, date, runtime; no still, no synopsis, no episode link). `max-w-3xl`.
  Unaired episodes are muted but kept.
- `src/server/metadata/tmdb.ts` — `toSeasons()` drops `poster_path`; `parseSeasonDetail()` drops
  the season `poster_path`/`air_date` and each episode's `still_path`/`overview`. The episode
  object is currently `{number, name, airDate, runtimeMinutes}` (`types.ts`).
- **The title payload already contains every season's `poster_path`** (`/tv/{id}` → `seasons[]`),
  so covers on the series page cost **no extra call**. The season payload
  `/tv/{id}/season/{n}` already contains the season poster, the season overview, and each
  episode's `still_path` + `overview` — so banners and synopses on the season page also cost
  **no extra call**. There is **no episode endpoint call** in the app today, and no episode route.
- Cache: `season_cache` and `media_cache` payloads are JSON, keyed as before; `SEASON_TTL_MS` and
  `SHELF_TTL_MS` are **6 hours**; `hasDetailPayload` deliberately excludes `seasons` so cached
  series are not mass-refetched just to gain a field (comment in `tmdb.ts`). No migration is
  planned.
- Image proxy: `/api/img/t/p/<size>/<file>` with an allowlist; sizes include `w185`, `w342`,
  `w500`, `w780`, `w1280`. `posterUrl(path, size)` builds it; there is no separate backdrop helper.
- The request control is per **title** and lives on the series page; asking for a series requests
  every season. Do not add per-season or per-episode request controls.
- Capture asserts the season surface already: `title-seasons-*`, `season-*`, `title-season-single`,
  `season-empty/unaired/error/stale`, keyboard stops, no overflow at 375/900 in both themes, and
  the stub's call log. The verify seed can write a season payload.

## Constraints that cannot move

- One Next process, App Router, Tailwind 4, Drizzle + SQLite, **no new dependency**, no schema
  change unless the council proves it earns a migration.
- **At most one TMDB call per season page, zero extra calls on the series page.** The payloads
  already carry the art; the design must not add an images endpoint or a per-episode fetch.
- The image proxy's route and allowlist are unchanged; every image goes through it.
- Episode synopsis missing is not an error: the page renders "not available" and stays clean.
- No change to the request path, the arr add flow, browse/search, or the shelf.
- One `npm run capture`, one `perception` gate at 8, one code review, one security audit.
- Real evidence: the verify seed has real TMDB ids (`85077` The Chosen, `84773` Rings of Power)
  and the stubs answer; season art must be photographed with real paths.

## Non-goals

Playback/progress tracking; watched state; per-episode requests; cast/guest stars per episode;
episode images endpoint; season images endpoint; alternative-language posters; new metadata
providers; search within a season; infinite scroll; a migration; notifications.

## Trade-off rows — take a position on each

**R1 — Seasons on the series page.** (a) keep text rows, add a small poster thumb; (b) poster
cards in a wrapped grid; (c) poster cards in a horizontal rail with the existing arrows; (d) keep
rows and put the art on the season page only. Weigh: a 20-season show, the 4-or-fewer rule, the
existing tab order, and that the poster is the thing a person recognises.

**R2 — The season page's own art.** (a) header only, as today; (b) season poster beside the
header, series backdrop behind it; (c) backdrop hero with the poster overlapping; (d) a wide
16:9 strip taken from the first episode's still. What is "season specific art" when TMDB has no
season backdrop? Name the fallback when the season poster is missing (Specials often have none).

**R3 — The episode view.** (a) rich rows on the season page only (still thumb + clamped synopsis);
(b) rich rows **and** a dedicated `/browse/tv/{id}/season/{n}/episode/{e}` page rendered from the
season cache (zero extra calls); (c) the route only, rows stay plain. Weigh: the user said
"episode pages"; deep links; the tab order; the cost of a fourth route; one episode page render
must not become a second season fetch.

**R4 — Synopsis in a list.** Always show the full text; clamp to 2–3 lines with no control; clamp
plus a disclosure; or hide it behind the episode page. Where does "displayed where available"
actually belong — row or page — and does the row keep its date scan?

**R5 — "Not available" and the after-air re-check.** Exact copy for (i) an unaired episode,
(ii) an aired episode TMDB has no synopsis for. The re-check rule: force a refetch only when the
cached payload was fetched **before** the episode's air date (one extra check, no loop), rely on
the 6 h TTL otherwise, or add a short retry window. Prove whichever you choose cannot loop.

**R6 — Fallbacks and weight.** Season poster missing → series poster, typographic season card, or
nothing? Episode still missing → series backdrop, typographic `S1E3`, or nothing? Which image is
`eager`/`priority`, and does a 20-season page now cost 20 poster requests?

## Evidence that would settle it

- One option per row, with the accepted cost named.
- A test proves the series page and the season page each make **no extra** TMDB call, and that the
  episode page reuses the season cache.
- A capture run photographs: the series page's seasons, a season page with art, an episode page
  with a banner and synopsis, and an episode with no synopsis ("Not available").
- The audit can state: no new egress, proxy unchanged, no URL built from a route segment.

## Seat brief

Each seat returns **at most 400 words**: its own proposal (not a menu), why, cost, the risk it
accepts, and what would change its mind. The experience seat also drafts the experience thesis in
observable terms for `perception` at 8. No seat scores an artifact — none exists yet. No code, no
implementation plan, no edits.