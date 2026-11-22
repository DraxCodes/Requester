# Lane 5 — shows, seasons and episodes

**Date:** 2026-11-22
**Council:** [lane-5-council.md](./lane-5-council.md) — Option B, decided under the user's standing
instruction on 2026-11-22.
**Fixed point:** `main` at `e160fa8` (lanes 1–4 shipped).

## 1. Goal

Make the three TV surfaces carry their own art and answer "what is this about" without a click:

1. **Series page** — seasons as a wrapped grid of season posters, not text rows.
2. **Season page** — its own cover beside the name over a dimmed series backdrop; episodes as
   rich rows with a 16:9 still and a two-line synopsis where one exists.
3. **Episode page** — a new route with a wide still, `S1E3`, name, date, runtime and the full
   synopsis; "Synopsis not available." when TMDB has none.

All of it comes from payloads the app already fetches. **Zero extra TMDB calls**, no migration,
no change to the request path.

## 2. Decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | **Season poster grid** on the series page (wrapped, number order, Specials last) | The only per-season art TMDB issues; the title payload already carries it |
| D2 | **Season poster + dimmed series backdrop** on the season page | No season backdrop exists; the backdrop is the show's, honestly, not the season's |
| D3 | **Rich rows + a dedicated episode route** | The user asked for episode pages; the route reads the season cache, so a warm page is zero calls |
| D4 | **Two-line synopsis in the row, silence when absent** | Answers "what is this about" on the season page; absence stays quiet so twenty gaps do not read as broken |
| D5 | **"Synopsis not available." on the episode page only** | The user's sentence, in the place with room for it |
| D6 | **Typographic fallbacks**, never repeated series art | `S3` / `S1E3` cards; a season poster-less card repeating the show's poster identifies nothing |
| D7 | **After-air recheck, bounded twice** | Force the season call only when the payload predates an aired episode's air date, and only once per 15 min per season |
| D8 | No schema change | New fields are optional JSON on the existing payloads; old cached rows stay valid |

## 3. Data

Payload additions only; all optional so a cached row written before this lane still reads.

```ts
type Season = { number; name; episodeCount; airYear; posterPath?: string | null };
type Episode = { number; name; airDate; runtimeMinutes; stillPath?: string | null; overview?: string | null };
type SeasonDetail = {
  seasonNumber; name; overview; episodes;
  posterPath?: string | null;
  airDate?: string | null;
};
```

- `posterPath` from TMDB `poster_path` (season list and season detail).
- `stillPath` from `still_path`; `overview` from each episode's `overview`.
- `asPath` validates the leading `/`; nothing absolute reaches the proxy.
- `isSeasonDetail` is unchanged: it already accepts the extra keys.
- `hasDetailPayload` is unchanged: no mass refetch; the 6-hour title TTL fills the poster in.

### 3.1 The after-air recheck

A pure predicate:

```
needsSynopsisRecheck(season, fetchedAt, today) =
  season.episodes.some((episode) =>
    !episode.overview &&
    episode.airDate !== null &&
    episode.airDate <= today &&
    fetchedAt.toISOString().slice(0, 10) < episode.airDate
  )
```

- A piece fetched **before** an episode aired, for that episode with no synopsis, is worth one
  forced refetch. A piece fetched after air is not: TMDB had its chance.
- A **successful** refetch writes `fetchedAt` past the air date, so the predicate is false for
  good. A **failed** refetch writes nothing, so the predicate stays true — therefore the forced
  branch is throttled to **one attempt per 15 minutes per season**, in memory. The 6-hour TTL
  still governs ordinary freshness. This closes the retry storm the risk seat caught.
- `airDate` null or in the future never triggers.

## 4. Server changes

`src/server/metadata/tmdb.ts`
- `toSeasons()` keeps `poster_path`.
- `parseSeasonDetail()` keeps the season `poster_path`/`air_date` and each episode's
  `still_path`/`overview`.

`src/server/metadata/index.ts`
- `getSeason` gains the recheck predicate + throttle described above. It stays one call.

`src/app/(app)/browse/[mediaType]/[tmdbId]/season/[seasonNumber]/episode/[episodeNumber]/page.tsx`
- **new.** Validates: `tv`, a valid id, the season in the cached title's list, then the episode in
  the cached season payload. 404 otherwise. Uses a per-request `cache()` memo shared by
  `generateMetadata` and the page, exactly as the other routes do.
- Renders: back to the season, banner (still `w780` or typographic `S1E3`), `S1E3` + name, date ·
  runtime, full synopsis or "Synopsis not available.", previous/next episode links.

## 5. The pages

### 5.1 Series page — seasons

- `SeasonList` becomes a wrapped poster grid: `grid-cols-2` at 375, `sm:grid-cols-4`,
  `lg:grid-cols-5`; each card is the season poster (2:3, `w185`/`w342`, lazy), the name, and
  "8 episodes · 2019".
- A missing poster is a typographic `S3` card (Specials keeps its name). No series-poster rung.
- A one-season series keeps one card labelled **Episodes** (today's word), not a grid of one.
- The list stays server-rendered; the whole card is one link; DOM order is season order.

### 5.2 Season page

- Header: the series backdrop (`w1280`) as a dimmed, rounded background behind a poster card
  (`w342`, eager), season name, count line and the season overview.
- Episode row: 16:9 still (`w300`, lazy) or a typographic `S1E3` box; number; name; date ·
  runtime; a two-line clamped synopsis when present. The whole row is the link to the episode.
- Unaired rows keep their date, stay muted, and show no synopsis copy in the list.
- The stale note and empty/error states stay.

### 5.3 Episode page

- Banner: the still (`w780`) in a 16:9 box, eager, or the typographic `S1E3` block.
- `S1E3` eyebrow, `h1` name, date · runtime, then the full synopsis or "Synopsis not available."
- Previous/next within the season, and a back link naming the season.
- No request control: asking is per title, and the series page owns it.

## 6. What changes, file by file

| File | Change |
| --- | --- |
| `src/server/metadata/types.ts` | optional `posterPath`, `stillPath`, `overview`, `airDate` |
| `src/server/metadata/tmdb.ts` | keep those fields in the parsers |
| `src/server/metadata/index.ts` | recheck predicate + 15-min throttle |
| `src/components/title/season-list.tsx` | poster grid + typographic fallback |
| `src/app/(app)/browse/[mediaType]/[tmdbId]/season/[seasonNumber]/page.tsx` | header art, rich rows, links |
| `.../episode/[episodeNumber]/page.tsx` | **new** episode page |
| `tests/browse.test.ts` | parser fields, recheck predicate, throttle, episode lookup |
| `scripts/seed.mjs` | real poster/still/overview paths in the season fixtures |
| `scripts/capture.mjs` | grid/still/episode assertions, call-count proof, two new shots |
| `docs/evidence/**` | regenerated + `episode-*.png` |
| `docs/notes/capture-harness.md` | the new shots and the fixture note |

No change to `src/server/arr/**`, `/requests`, the request chip, the proxy, the shelf, or search.

## 7. Evidence

**Unit**

- `parseTitleDetail` keeps a season's `poster_path`; a bad path is null.
- `parseSeasonDetail` keeps the season poster/air date and every episode's still/overview;
  missing fields are null, not `undefined`-shaped crashes.
- The recheck predicate: true only for an aired, synopsis-less episode whose payload predates its
  air date; false for unaired, null-date, already-posted, and payload-after-air cases.
- The throttle: a failed forced refetch does not retry on the next request; after the window it
  does. A successful refetch clears the predicate.
- Episode lookup: a season that lists no such episode is a 404 (route validation is pure enough to
  test through the page's helper or the metadata seam).

**Capture**

- The series page shows a season poster per season, in number order with Specials last, and makes
  **no season call** (the stub's season counter stays flat).
- The season page shows its own poster over the backdrop, a still per episode, and a clamped
  synopsis; it makes **exactly one** season call.
- The episode page opens from a row with **no additional** season call, shows the banner and the
  full synopsis.
- An episode whose payload has no overview says "Synopsis not available." and takes no extra call.
- Unit tests, not the capture, prove the after-air refetch and its 15-minute throttle: the window
  is a same-day condition and the throttle is process memory. The capture photographs the two
  visible states and the call counts.
- No page overflows at 375/900 in both themes; the episode page's stops are ringed.
- Shots: `episode-{375,900}-{dark,light}.png`, `episode-no-synopsis-375-dark.png` and
  `episode-error-375-dark.png`; the season and title matrices regenerate with art.

**Gate:** one `perception` score at 8 or above on the shots and the thesis in the council §4.

## 8. Risks, and what would refute this

| Risk | Refutation |
| --- | --- |
| The episode page doubles the season fetch | A capture assertion counts season requests across the episode page render |
| A missing synopsis retries forever | The throttle test fails the fetch twice and sees one call |
| A 20-season grid is 20 broken images | Fixed 2:3 boxes, lazy loading, typographic fallbacks; the long-series test |
| Repeated series art pretends to be season art | No series-poster rung; a test renders a poster-less season as `S3` |
| A URL probes for episodes that do not exist | Unknown season/episode 404s before any fetch; a test covers both |
| The clamp buries the date scan | The row keeps date/runtime on its own line; the gate reads the shot |

## 9. Out of scope

Playback or watched state; per-episode requests; guest cast; episode/season images endpoints;
alternative-language posters; a season rail; infinite scroll; a migration; notifications; any
change to the request flow.

## 10. Done when

The series page presents seasons as art in number order; the season page has its own cover, a
still per episode and a clamped synopsis; every episode has a page with a banner and either its
synopsis or "Synopsis not available."; a synopsis-less aired episode is rechecked once after air
and never in a loop; the pages make no extra TMDB calls; `npm test` and `npm run build` are green;
one `npm run capture` passes and writes the shots; `/code-review` is clean; the `perception` gate
is **8 or above**.

## 11. As built

**Gate:** `perception`, target 8. Iteration 1 scored **7/10** and named five flaws; iteration 2
scored **8/10 — Clean & Clear** and shipped. All five are closed on the regenerated evidence:

1. the 375 synopsis no longer cuts mid-word (`synopsisExcerpt`, word boundary + trailing stopword
   trim, no CSS clamp);
2. the poster-less fallback is `S0` / `S3`, so "Specials" is no longer printed twice;
3. the episode error state offers **Try again** (or **Open settings** for an unconfigured admin);
4. the episode route is photographed at 375/900 × dark/light with four overflow assertions, plus
   an error shot;
5. the pager carries **Previous** / **Next** labels above the neighbouring episode names.

### Deviations from the written plan

- **The row excerpt is three lines at 375, not the two the council adopted.** The decision that
  displaced the line count was "end on a word": a two-line CSS clamp cannot do that, and a
  character budget short enough for two mobile lines loses most of the synopsis. The gate read
  the result as a nit, not a defect; the council's line rule is superseded by the word rule.
- **The fallback is `S0`, not the season name.** The name repeated the caption underneath it; the
  number is one grammar with `S1E3` and the caption still says "Specials".
- **The episode page shares the season page's error copy and actions**, not a second wording.
- **`generateMetadata` checks season membership before `seasonFor`.** The audit found that the
  metadata pass could mint a season fetch for `/season/999/episode/1` before the page 404'd; the
  check is now in both passes, and the capture asserts the 404 with no call.
- **The episode matrix and error shot were added after the first gate**, which named the missing
  widths and the missing action.
- **Body measure tightened to `max-w-[56ch]`** on the episode synopsis and season overview.

### Follow-ups accepted at 8

The gate's remaining nits, not shipped in this lane:

1. the episode page does not repeat the season page's stale sentence when the season payload is
   stale (outage-only state);
2. "TMDB lists no episodes for this season yet." reads as a pending season on a finished Specials
   bucket;
3. the identity line under the `h1` is `text-xs` on the episode page and `text-sm` on the season
   page;
4. the episode route has no keyboard tab-order section in `keyboard.md`; the global focus ring
   covers it, but it is unasserted.

### Numbers

- `npm test` — 25 files, **286 tests**.
- `npm run build` — green, the episode route emitted.
- `npm run capture` — **295/295 assertions PASS, 0 FAIL**; four episode shots, the no-synopsis shot,
  the error shot, the regenerated season and title matrices; the season and episode overflow
  assertions included.
- Security audit — **PASS**, seven claims, one low finding (the metadata membership check) fixed
  and pinned by the capture.
- Gate seat routability: the first re-score call missed the provider's 80% floor by 0.0009%; a
  retry routed, so no seat change was made.