# Lane 3, slice 3 — TV seasons and episodes

**Type:** lane slice spec
**Status:** agreed 2026-11-19
**Parent:** `.scratch/requester/lane-3-slice-2.md`, gate `perception` 8
**Council:** [lane-3-slice-3-council.md](lane-3-slice-3-council.md)
**Rubric:** `perception`, target **8**. Floor: `npm run build`, `npm test`, `npm run typecheck`
**Verify:** seam `verify.capture` (`npm run capture`), widths 375/900 × light/dark

## 1. Goal

A TV title page has facts, cast and a trailer, but says nothing about what the series
contains. After this slice, a TV title page carries a **Seasons** block below the cast rail, and
each season opens a **season page** listing its episodes.

- A TV title page shows one row per season — season name, episode count, year — after the cast
  rail and before the trailer. Season 0 is last and labelled **Specials**.
- A row links to `/browse/tv/[tmdbId]/season/[n]`, a server-rendered page with the season's
  synopsis and its episodes (number, title, air date, runtime).
- A film page is unchanged. A series with no seasons renders no block.
- **Nothing about the request changes.** The chip still asks for the series and Sonarr still
  decides what to monitor.

## 2. Decisions

Settled by the council on 2026-11-19 and confirmed by the user the same day.

| # | Decision | Chosen | Why (one line) |
| --- | --- | --- | --- |
| S1 | Where seasons live | **Hybrid (C):** compact list inline, each row links to a season route | The list is already in the payload the page fetches; episodes cost one call and only when asked for. |
| S2 | Placement | **After `CastRail`, before `TrailerSection`** | The user's choice; keeps the season rows from competing with the chip, and the structure still precedes the trailer. |
| S3 | Fetch timing | **Server render of one season on its route** (R2 D) | No client island, no N calls on the title page, no chunked `append_to_response`. |
| S4 | Cache | **`seasons` on the title payload, out of `hasDetailPayload`; episodes in their own keyed row** | Free on the title; a season degrades to stale instead of blank, and a bad write cannot poison the title. |
| S5 | Episode density | **Number, title, air date, runtime + the season's own synopsis above the list** | 2–1 in council; the season synopsis carries the context that 20 clamped overviews would bury. |
| S6 | Specials and unaired | **Season 0 last, labelled Specials; unaired muted with its date; no cap** | Hiding either makes the list lie about the show's shape. |
| S7 | Single-season series | **No "Seasons" heading; one row labelled "Episodes"** | One fewer fork between "series" and "long film". |
| S8 | Scope line | **One factual line under the rows:** "Asking for a series requests every season." | Chip and body untouched; the line stops the rows reading as a season-scoped request. |
| S9 | Cast rail size | **Cards 10 → 9.5rem at `sm`, 7.75 → 7rem below it; the character line reserves one line instead of two** | The user asked for a smaller rail; this is the most it can shrink while six cards still overflow and keep the edge peek. |

S9's constraint is measured: at 900 the content width is 852px and six 152px cards plus five
20px gaps are 1012px, so the rail still scrolls and the arrows still appear. At the page's
976px max width the peek is 36px. A card at 9rem would stop overflowing at 1024px and wider,
so 9.5rem is the floor unless the rail-shape decision is revisited.

## 3. Data

### 3.1 Types

`src/server/metadata/types.ts`:

```ts
/** One season, as the title payload lists it. Cheap: no episode data. */
export type Season = {
  /** TMDB `season_number`. 0 is Specials and always sorts last. */
  number: number;
  /** TMDB `name`, or "Season N" / "Specials" when TMDB omits it. */
  name: string;
  episodeCount: number;
  /** From `air_date`; null when TMDB has no date for the season. */
  airYear: number | null;
};

/** One episode, reduced to what the list scans. */
export type Episode = {
  number: number;
  name: string;
  /** TMDB `air_date`, `YYYY-MM-DD`, already validated. Null when absent. */
  airDate: string | null;
  runtimeMinutes: number | null;
};

/** One season's page payload. Its own cache row, not the title's. */
export type SeasonDetail = {
  seasonNumber: number;
  name: string;
  overview: string | null;
  episodes: Episode[];
};

export type SeasonState = "fresh" | "stale" | "unconfigured" | "error";

export type SeasonResult = {
  season: SeasonDetail | null;
  state: SeasonState;
};
```

`ShelfTitle` gains `seasons?: Season[]` beside `seasonCount`/`episodeCount`, with the comment
that it is detail-only and that absent means "keep".

### 3.2 Parsing

`parseTitleDetail` maps `seasons` (TMDB sends it in the base `/tv/{id}` response):

1. `seasons` absent, or not an array → `undefined` (keep whatever the cache had).
2. `seasons: []` → `[]` (a definitive "this series lists no seasons"; clears an older list).
   Same absent-vs-empty rule as `genres` and `videos`.
3. Each entry: `number` must be an integer ≥ 0 (`Number.isInteger`); anything else is dropped.
4. `name` is `asString(name)`; fallback `number === 0 ? "Specials" : "Season " + number`.
5. `episodeCount` is `asNumber(episode_count) ?? 0`.
6. `airYear` is the 4-digit prefix of `air_date`, else null.
7. Sort ascending by `number` **with 0 last** — specials are reference, not season one.
8. No cap: a 21-season series keeps 21 rows.

`parseSeasonDetail(raw, seasonNumber)` (new, `tmdb.ts`):

1. `episodes` must be an array, else `[]`.
2. Each entry: `number` integer ≥ 0, `name` fallback `"Episode " + number`, `airDate` only when
   it matches `/^\d{4}-\d{2}-\d{2}$/`, `runtime` finite number or null.
3. Sort ascending by episode number; duplicates by number are kept in TMDB's order.
4. `overview` is the season-level `asString(item.overview)`.
5. `name` is `asString(item.name)` falling back to `Specials`/`Season N` — the
   same helper the season list uses, so an unnamed season cannot be called two
   things on two pages.

`fetchSeason(credential, { tmdbId, seasonNumber })` calls `/tv/{tmdbId}/season/{seasonNumber}`
through the same `requestJson`/`buildUrl` path — **no second URL builder**, so the credential
shape and the fixed origin are inherited.

### 3.3 Cache

A new table in `src/server/db/schema/media.ts`, generated by `npm run db:generate`:

```ts
export const seasonCache = sqliteTable(
  "season_cache",
  {
    tmdbId: integer("tmdb_id").notNull(),
    mediaType: text("media_type", { enum: ["tv"] }).notNull(),
    seasonNumber: integer("season_number").notNull(),
    payload: text("payload").notNull(),
    fetchedAt: integer("fetched_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.tmdbId, table.mediaType, table.seasonNumber] })],
);
```

`media_type` is in the key because TMDB reuses ids across film and series; seasons only ever
write `"tv"`, but the key keeps the same discipline as `media_cache`.

`src/server/metadata/cache.ts` gains `readSeason` and `writeSeason`:

- **Read** parses the row and validates it with `isSeasonDetail` (the same shape check
  `isShelfTitle` does). An invalid row is a **miss**, never a render.
- **Write happens only after a successful fetch.** A thrown request or a non-200 writes
  nothing — the row keeps serving what it had.
- A successful fetch with no episodes writes `episodes: []`. That is a *confirmed* empty and
  is what stops absent-means-keep refetching an unaired season forever.
- Season rows are replaced wholesale on success; there is no merge, because a season payload
  has one writer and one shape.
- TTL: `SEASON_TTL_MS = SHELF_TTL_MS` (6h). Episodes move weekly at most, so the same window
  is right; a separate constant keeps the two policies nameable.

`mergeTitlePayload` gains the `seasons` row with the same absent-means-keep guard as `cast`.

`hasDetailPayload` **does not** gain `seasons`. It follows `trailers` and `externalIds`: a
payload cached before this slice stays fresh and gains seasons on its next TTL refresh.

### 3.4 Season number validation

The route accepts `seasonNumber` only when it matches `/^\d{1,3}$/` and parses to an integer.
It then requires that number to appear in the **cached title's** `seasons`. Both failures are
`notFound()` and **no upstream call is made**. A `/browse/movie/…/season/1` URL is `notFound()`
before the metadata seam is touched.

This is the quota guard: a URL cannot mint cache rows or upstream calls for seasons the app
has no evidence exist. A season number from the user never reaches a path or a cache key
unvalidated.

## 4. The Seasons block

`src/components/title/season-list.tsx`, server-rendered, no island.

- Props: `{ tmdbId: number; seasons: Season[] }`; `single` is derived as `seasons.length === 1`.
- Renders nothing when `seasons.length === 0`.
- `section` with `data-season-section`.
- **More than one season:** `h2` reading **Seasons** (`id="seasons"`), then a `ul role="list"`.
- **One season:** no heading; the single row's label is **Episodes**.
- Each row is a `Link` to `/browse/tv/{tmdbId}/season/{number}`:
  - label: the season name, except the default `Season N` case where the label stays `Season N`
    (no invented names), and Specials where it is `Specials`;
  - meta on the right: `{episodeCount} episodes` and the year when there is one, separated by
    `·`; the year is omitted when absent.
  - `data-season-row={number}` for the capture.
- Rows are one column at 375 and a two-column grid from `sm` **when there are more than four
  seasons**, so a long series does not double the page. Four or fewer stays one column, where a
  second column would leave a hole.
- The list carries hover and focus affordances (the house `hover:bg-elevated` row) and the
  capture photographs the hover state — no hover state has ever been captured in this app.
- Under the list, one muted line: **Asking for a series requests every season.**

The facts line already prints "N seasons"; this block never repeats it.

## 5. The season page

`src/app/(app)/browse/[mediaType]/[tmdbId]/season/[seasonNumber]/page.tsx`, `force-dynamic`,
server-rendered.

Order of work:

1. Parse the media type, the id and the season number. Any failure → `notFound()`.
2. `getTitleDetail` (memoised per request, the same `cache()` shape the title page uses).
   - `state === "notfound"` or `title === null` → `notFound()`.
   - `mediaType !== "tv"` → `notFound()`.
   - the season number must be in `title.seasons` → otherwise `notFound()`.
3. `getSeason({ tmdbId, seasonNumber })`.

Layout:

- Back link: `← {series title}` to `/browse/tv/{tmdbId}`. It is the **first stop
  inside the page content** (`main`); the header's own controls precede it, as they
  do on every page. It names the series rather than saying "Back".
- The page sets its own document title from the season number.
- `h1`: the season name ("Season 3", "Specials", or TMDB's own name).
- A muted meta line: `{n} episodes` and the year when the season has one.
- The season's `overview` when there is one, ~62ch, the same body style as the title page.
- The episode list, `ol role="list"`:
  - number (tabular numerals, muted, fixed column), title, then `air date · runtime` muted;
  - at 375 the date and runtime sit under the title; from `sm` they are a right-aligned column;
  - **unaired** episodes (air date after today) are muted and keep the date — the date is the
    label, no "coming soon" copy;
  - episodes with no runtime show only the date; no placeholder dash column. An episode with
    no date at all reads **No date yet** rather than leaving an empty column;
- No request chip, no trailer, no cast on this page.

States:

| State | What renders |
| --- | --- |
| fresh | the page above |
| stale (cached, fetch failed) | the cached page + **Showing what we saved earlier — TMDB didn't answer just now.** (the title page's sentence, verbatim) |
| empty season (`episodes: []`) | the heading, the meta line, and **TMDB lists no episodes for this season yet.** |
| error (nothing cached, fetch failed) | **We couldn't load this season.** / **TMDB didn't answer. Try again in a moment.** / a **Try again** link to the same URL |
| unconfigured (no key, nothing cached) | **TMDB isn't connected.** with the title page's admin/non-admin sentence, and **Open settings** for an admin — no retry, because a retry cannot succeed |
| TMDB 404 for a season the title lists | the error panel, not a bare 404 — the two caches disagree, and retrying is the honest action |

## 6. What changes, file by file

| File | Change |
| --- | --- |
| `src/server/metadata/types.ts` | `Season`, `Episode`, `SeasonDetail`, `SeasonState`, `SeasonResult`; `ShelfTitle.seasons` |
| `src/server/metadata/tmdb.ts` | `toSeasons`, `parseSeasonDetail`, `fetchSeason`; `append_to_response` unchanged |
| `src/server/db/schema/media.ts` | `seasonCache` |
| `src/server/db/schema/index.ts` | export it |
| `drizzle/0003_*.sql`, `drizzle/meta/*` | generated by `npm run db:generate` |
| `src/server/db/migrations.ts` | `EXPECTED_MIGRATION_COUNT` 3 → 4 |
| `src/server/metadata/cache.ts` | `SEASON_TTL_MS`, `readSeason`, `writeSeason`, `isSeasonDetail`; `seasons` in the merge |
| `src/server/metadata/index.ts` | `getSeason`; `seasons` stays out of `hasDetailPayload` |
| `src/lib/format.ts` *(new)* | `formatRuntime` moved from the title page; `formatAirDate` (en-GB, UTC, deterministic); `formatEpisodeCount` and `formatSeasonName` shared by the list, the page and the parser |
| `src/lib/media-route.ts` *(new)* | `toMediaType`/`toTmdbId` moved out of the title page; `toSeasonNumber` added, so both browse routes parse their segments through one module |
| `src/components/title/season-list.tsx` *(new)* | §4 |
| `src/components/title/cast-rail.tsx` | S9: card widths and the one-line character |
| `src/app/(app)/browse/[mediaType]/[tmdbId]/page.tsx` | render `SeasonList` between cast and trailer; import `formatRuntime` from the new module |
| `src/app/(app)/browse/[mediaType]/[tmdbId]/season/[seasonNumber]/page.tsx` *(new)* | §5 |
| `scripts/seed.mjs` | TV detail payloads with seasons; season payloads (populated, unaired, empty, specials) |
| `scripts/capture.mjs` | the stub's season endpoint and a request counter; assertions and shots |
| `tests/browse.test.ts` | parse, merge, cache write rules, season-number rejection, `fetchSeason` URL |
| `tests/migrations.test.ts` | expects 4 |
| `docs/notes/capture-harness.md` | the new stub endpoint, the counter, and the traps |
| `docs/evidence/capture.md`, `keyboard.md` | generated by the run |

## 7. Evidence

**Data / unit:**

1. `parseTitleDetail` maps seasons, drops a non-integer number, falls back to
   `Season N`/`Specials`, sorts ascending with 0 last, and keeps 21 entries without a cap.
2. `seasons` absent → `undefined` (keep); `seasons: []` → `[]` (clear); a later payload without
   `seasons` keeps the stored list.
3. `seasons` is not part of `hasDetailPayload`: a payload with seasons but without genres, cast,
   runtime or season count is still "needs a fetch".
4. `parseSeasonDetail` maps and sorts episodes, drops a malformed `air_date`, returns `[]` for
   a non-array `episodes`, and keeps the season-level overview.
5. `readSeason` treats an invalid payload as a miss; `writeSeason` is not called on a thrown
   fetch; a successful empty season writes `episodes: []`; an expired row refetches.
6. Season number rejection: `abc`, `-1`, `1e3`, `1000`, a number absent from the list, and any
   film id all fail before a fetch.
7. `fetchSeason` requests `/tv/{id}/season/{n}` and carries the credential in the same shape as
   the detail call.

**Capture (one run, production build, seeded fixtures):**

8. The TV title page shows a **Seasons** region between the cast rail and the trailer, with one
   row per seeded season, Specials last and labelled, and every row's link matching
   `/browse/tv/{id}/season/{n}`.
9. The single-season fixture renders one row labelled **Episodes** and no **Seasons** heading.
10. The no-seasons fixture renders no seasons region.
11. The season page shows the heading, the synopsis, every episode in order with number, title
    and date, the unaired episode muted, and no request chip.
12. The empty season renders **TMDB lists no episodes for this season yet.**
13. **Zero** requests reach the stub's `/3/tv/` paths while the warm TV title page renders;
    the first season view makes **exactly one** `/3/tv/{id}/season/{n}` request; a reload makes
    **zero**.
14. A stub 500 after a successful load keeps the cached episodes and shows the stale sentence.
15. A cold failure shows the error panel and its **Try again** link.
16. `/browse/movie/{id}/season/1` and a season number not in the list both 404.
17. The cast rail still overflows at 375 and 900, keeps six 4:5 boxes and one caption baseline,
    and shows its arrows at 900 after S9.
18. The keyboard pass: the title page's season rows are ringed stops; on the season page the
    back link is the first stop inside `main` and is ringed.
19. No page overflow at any declared width or theme; no console errors on the normal path.

**Shots** (in `docs/evidence/`):

- `title-tv-{375,900}-{light,dark}` — the TV title page with the seasons block.
- `title-seasons-375-dark.png`, `title-seasons-900-light.png` — the block close up.
- `title-seasons-hover-375-dark.png`, `title-seasons-hover-900-light.png` — a row hovered.
- `title-season-single-375-dark.png` — the single-season shape.
- `season-{375,900}-{light,dark}` — the season page matrix.
- `season-empty-375-dark.png`, `season-stale-375-dark.png`, `season-error-375-dark.png`.
- `title-cast-*` and `title-cast-arrows-900-light.png` regenerated after the shrink.

## 8. Risks, and what would refute this

- **The seasons block reads as a control.** It sits after the cast rail to keep it out of the
  chip's way, but a list of links is still navigation. If the gate reads it as competing with
  **Ask for it**, the answer is a lighter row treatment, not a move back above the cast.
- **A long series makes a long page.** 21 seasons is 21 rows; the two-column grid from `sm`
  halves it on desktop and nothing halves it at 375. If the gate reads the 375 page as
  seasons-dominated, the fallback is a cap with a "latest seasons first" order — a shape change,
  and it returns to the user before it is taken.
- **Cache disagreement.** The title's season list can be up to six hours old; a renumbered
  season then 404s upstream. The page shows the error panel rather than a bare 404, and the
  next title refresh fixes it. There is no repair action in this slice.
- **The cast shrink can break the rail.** If the capture's overflow assertion fails at 900, the
  card width goes back up — the shrink is cosmetic and the rail is not.
- **A second freshness policy.** Season rows are 6h like the title, but they are a second row to
  clear when the credential changes. `clearRowSnapshots` is about list snapshots and does not
  apply; if a credential changes, a stale episode row is wrong but harmless (it is TMDB data,
  not credential data) — recorded, not hidden.
- **The first migration since 0002.** `EXPECTED_MIGRATION_COUNT` must move with it, or the
  health probe answers ready for a database missing the table; `tests/migrations.test.ts` is
  the guard.
- **A detail payload that grows.** Every TV detail row now carries its season list (a few
  hundred bytes to a few kilobytes). Accepted: it is what removes the extra call.

## 9. Out of scope

- Season-scoped or per-episode requests, monitoring flags, and any second chip.
- Episode stills, episode pages, playback, "next episode" affordances.
- A Sonarr-driven episode list, or any arr data on this page.
- Changes to the browse rails, the cast rail beyond S9, the trailer, or `/requests`.
- A background refresh, a new dependency, or a client island.
- The trailer's Escape nit and the rail-that-fits coverage note from slice 2.

## 10. Done when

A seeded TV title at 375 and 900 in both themes shows the Seasons block between cast and
trailer with Season 0 last, its single-season sibling shows one **Episodes** row, and the
no-seasons fixture shows no block; the season page renders the synopsis and its episodes with
specials, unaired, empty, stale and error states all photographed and asserted; the warm title
render makes no TMDB call and the first season view makes exactly one; a bad or absent season
number 404s before any fetch; the cast rail still overflows at 900 after the shrink; `npm run
build`, `npm test` and `npm run typecheck` are green; one `npm run capture` passes every
assertion and writes the shots; `/code-review` is clean; and the `perception` gate scores **8 or
above** against the council's thesis.

## 11. Gate

**Rubric:** `perception`. **Target:** 8. **Score:** **8/10 — Clean & Clear**. **Verdict:**
`SHIP` (2026-11-19).

Evidence: one `npm run capture` on the standalone build, **255 PASS / 0 FAIL**; `keyboard.md`
records six ringed season rows and the season page's back link as the first stop inside `main`;
floor: `npm run build` pass, `npm test` 21 files / 227 tests, `npm run typecheck` clean.

Five nits keep it off 9, all accepted rather than fixed:

1. Specials prints "0 episodes · 2020" directly above "TMDB lists no episodes for this season yet."
2. The unaired boundary is a muted title; every date is muted, so the scanned date column shows no future edge at `sm`.
3. The scope line is redundant under a single **Episodes** row.
4. The unconfigured season and "No date yet" states are implemented but neither shot nor asserted.
5. The stale note sits below all eight rows, off the first viewport at 375 — the title page's own pattern.