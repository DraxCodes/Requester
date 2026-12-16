# Lane 9 — genre discovery

**Date:** 2026-11-28
**Council:** skipped by user decision. The user settled the shape in conversation on
2026-11-28: a parameterised genre route, two labelled rows (films and series) per genre,
genre selectable from browse, title chips **and** a card genre line.
**Fixed point:** `main` at `ced79bf` (384 tests / 35 files, typecheck/build green,
capture 347/347, Plex lane deployed to `:3000` and `:3001`).

## 1. Goal

Make genre a first-class way through the catalogue.

- Every title carries genre information: a genre line on the card, chips on the title page.
- A chip is a link. Clicking **Science Fiction** on a film, or **Sci-Fi & Fantasy** on a
  series, lands on one genre page that shows both **films** and **series** of that genre.
- `/browse` gains a genre menu and a sort switch, so a person can choose **Sci-Fi** and
  then **Popular** or **Upcoming** without typing a URL.
- Genre lists are cached like every other browse row, so a render never waits on TMDB and a
  TMDB outage leaves the last good lists in place.

## 2. Scope

### In scope

- A code-owned TMDB genre catalogue with the movie/TV pairing and slugs.
- `genre_ids` from list/search payloads and `genres[].id` from detail payloads, stored on
  `ShelfTitle`.
- A parameterised genre row: `/browse?genre=<slug>&sort=popular|upcoming`, cached under
  `genre:<mediaType>:<genreId>:<sort>` in the existing `shelf` table.
- A `/browse` genre menu (`GenreFilter`) and a Popular/Upcoming sort switch.
- Two labelled rails per genre (films, series), narrowing with the existing All/Films/Series
  filter.
- Clickable genre chips on the title page.
- One genre on the poster card's meta line, as text.
- Tests, capture assertions and evidence for every state.

### Out of scope

- A database migration. The catalogue is reference data in code; the row id is already
  `shelf.id` (text), so the existing table holds genre rows unchanged.
- Pagination or "see all" for a genre rail. It is 12 titles, like every browse row.
- Multiple genres in one query (`?genre=a,b`). One genre at a time.
- A genre page on `/` (home). Home keeps its three rails and gains the card genre line.
- Genres on season or episode pages. Genres are title-level.
- Any change to the request path, Plex ownership, or arr.
- A live TMDB vocabulary fetch. See D2 and §9.

## 3. Decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | **One parameterised row per `(genre, kind, sort)`**, cached in `shelf` | A fixed row per genre × kind × sort explodes `ROW_SPECS` and `seed.mjs`; a live fetch breaks stale-on-error. A row id is already a string, so the table needs no change. |
| D2 | **The genre catalogue is code-owned** (`src/lib/genres.ts`), not fetched from `/genre/*/list` | TMDB's genre ids and names are stable reference data. Hard-coding removes a network dependency, a cache table, a migration and a cold-start failure mode. A new TMDB genre is added in one file. |
| D3 | **Film and TV are paired explicitly, with per-kind labels** | `Science Fiction` (878) and `Sci-Fi & Fantasy` (10765) are different sets. Pairing them under one **Sci-Fi** page answers the user's request; labeling the TV rail **sci-fi & fantasy** keeps the claim true. Where TV's genre is a broader or absent match (Adventure, Fantasy, Horror, Romance, Thriller), the genre is film-only rather than mislabeled. |
| D4 | **Two labelled rails, one per kind** | No merge rule, no interleave, no hidden second call. The existing All/Films/Series filter narrows the pair to one rail. |
| D5 | **`Popular` is `popularity.desc`, not a weekly window** | `/discover` has no "popular this week" filter. The rails say **Popular sci-fi films**, not "Popular this week", because the endpoint cannot keep that promise. |
| D6 | **`Upcoming` is a coming-soon window, not a calendar** | Film: `primary_release_date.gte=<today>`. TV: `first_air_date.gte=<today>`. Both sort by popularity. No release date is printed, so no regional promise is made. `region=GB` is sent on film discovery to match the app's en-GB language. |
| D7 | **Card genre is text; only the title page's chips are links** | `PosterCard` is one link. A nested genre anchor would be invalid HTML and a second focus stop. The card line is discovery information; the title page is the click target. |
| D8 | **Every canonical genre has a page; the browse menu features ten** | A title's `History` chip still links to `/browse?genre=history`. The menu stays short; an **All genres** disclosure reaches the rest. |
| D9 | **`genreIds` is additive on `ShelfTitle`** | `genres: string[]` stays the display vocabulary for old cached payloads and the title page. Cards resolve `genreIds` through the catalogue. A detail payload without ids still renders; the chip just may not be a link until the TTL refresh. |

## 4. The genre catalogue

`src/lib/genres.ts` is pure and client-safe. It has no server imports, so the card, the
chip and the server seam can all read the same table.

```ts
export type GenreSort = "popular" | "upcoming";
export type GenreMedia = "movie" | "tv";

export type GenreKind = {
  id: number;
  /** TMDB's name, used on the title page's chip and in copy. */
  label: string;
  /** Short form for the card's meta line. */
  shortLabel: string;
};

export type GenreDef = {
  /** Stable URL word. Never derived from a label at render time. */
  slug: string;
  /** The word on the genre chip / page heading. */
  label: string;
  movie?: GenreKind;
  tv?: GenreKind;
};

export const GENRES: readonly GenreDef[];
export const FEATURED_GENRES: readonly string[];
export function genreBySlug(slug: string): GenreDef | null;
export function genreForTitle(
  mediaType: GenreMedia,
  id: number | null | undefined,
  name?: string | null,
): GenreDef | null;
export function genreKindForTitle(
  mediaType: GenreMedia,
  id: number | null | undefined,
  name?: string | null,
): GenreKind | null;
```

### 4.1 The table

Every TMDB movie and TV genre is present. `—` means the kind has no honest counterpart;
that genre page shows one rail.

| slug | menu label | film (id / name / short) | TV (id / name / short) |
| --- | --- | --- | --- |
| `sci-fi` | Sci-Fi | 878 Science Fiction / Sci-Fi | 10765 Sci-Fi & Fantasy / Sci-Fi |
| `action` | Action | 28 Action / Action | 10759 Action & Adventure / Action |
| `adventure` | Adventure | 12 Adventure / Adventure | — |
| `animation` | Animation | 16 Animation / Animation | 16 Animation / Animation |
| `comedy` | Comedy | 35 Comedy / Comedy | 35 Comedy / Comedy |
| `crime` | Crime | 80 Crime / Crime | 80 Crime / Crime |
| `documentary` | Documentary | 99 Documentary / Documentary | 99 Documentary / Documentary |
| `drama` | Drama | 18 Drama / Drama | 18 Drama / Drama |
| `family` | Family | 10751 Family / Family | 10751 Family / Family |
| `fantasy` | Fantasy | 14 Fantasy / Fantasy | — |
| `history` | History | 36 History / History | — |
| `horror` | Horror | 27 Horror / Horror | — |
| `kids` | Kids | — | 10762 Kids / Kids |
| `music` | Music | 10402 Music / Music | — |
| `mystery` | Mystery | 9648 Mystery / Mystery | 9648 Mystery / Mystery |
| `news` | News | — | 10763 News / News |
| `reality` | Reality | — | 10764 Reality / Reality |
| `romance` | Romance | 10749 Romance / Romance | — |
| `soap` | Soap | — | 10766 Soap / Soap |
| `talk` | Talk | — | 10767 Talk / Talk |
| `thriller` | Thriller | 53 Thriller / Thriller | — |
| `tv-movie` | TV Movie | 10770 TV Movie / TV Movie | — |
| `war` | War | 10752 War / War | 10768 War & Politics / War |
| `western` | Western | 37 Western / Western | 37 Western / Western |

**Featured order** (the chip row): `sci-fi`, `action`, `comedy`, `drama`, `crime`,
`animation`, `family`, `mystery`, `documentary`, `horror`.

`genreForTitle` resolves by id first, then by a case-insensitive name match within the
media type. It returns null for a genre TMDB added after this lane, and the chip renders as
plain text.

## 5. URL contract

`/browse` stays the URL-is-state page (lane 1, D1-A). Two parameters are added:

| URL | Meaning |
| --- | --- |
| `/browse` | The existing three rails. |
| `/browse?genre=sci-fi` | Sci-Fi, popular, both kinds. |
| `/browse?genre=sci-fi&sort=upcoming` | Sci-Fi, coming soon, both kinds. |
| `/browse?genre=sci-fi&type=films` | Sci-Fi films only. |
| `/browse?genre=sci-fi&type=series&sort=upcoming` | Sci-Fi & fantasy series coming soon. |
| `/browse?genre=banana` | Unknown slug → the default page, exactly like `?type=banana`. |

- `sort` is omitted when it is `popular`, so the default genre URL has one spelling.
- `type` keeps its existing spelling (`all` omitted, `films`, `series`).
- `genre` is preserved when `type` changes; `type` is preserved when the genre or sort
  changes; `refresh=1` is preserved by `withRefresh`.
- A search (`?q=`) still owns the page. The genre menu is hidden while searching, and a
  `q` in the form does not silently drop an existing genre: the form is unchanged, so
  submitting a search is the deliberate way out of the genre cut.
- A genre with no rail for the selected kind (e.g. `horror` + `type=series`) renders one
  panel: **This genre is films only.** with a link back to `type=films` /
  `type=all`. It is not an error and not an empty rail.

`src/lib/browse-filter.ts` gains:

```ts
export function parseBrowseGenre(raw: string | undefined | null): string | null;
export function parseGenreSort(raw: string | undefined | null): GenreSort;
// filterHref gains genre/sort and preserves both:
export function filterHref({
  path, filter, q, genre, sort,
}: { path: string; filter: BrowseFilter; q?: string; genre?: string | null; sort?: GenreSort }): string;
```

`genreHref({ slug, filter, sort })` is a thin wrapper over `filterHref({ path: "/browse", ... })`.
Title chips use `genreHref({ slug, filter: "all" })`, so a chip always lands on both kinds.

## 6. Screen map and copy

### 6.1 `/browse` — the genre menu

Below the existing All/Films/Series chips, only when a genre page is not a search and TMDB
is configured:

```text
Find something to watch
Popular on TMDB this week, plus what’s in cinemas soon and what’s still airing.

[ Search films and shows ] [ Search ]

All   Films   Series
Sci-Fi  Action  Comedy  Drama  Crime  Animation  Family  Mystery  Documentary  Horror
▸ All genres

(when a genre is selected)
Sci-Fi                                   Popular   Upcoming
Popular sci-fi films
[ posters ... ]
Popular sci-fi & fantasy series
[ posters ... ]
```

- `GenreFilter` is a second `<nav aria-label="Filter by genre">`: a chip row of
  `FEATURED_GENRES`, then a `<details>` **All genres** listing every catalogue slug as a
  link. No client JavaScript; links and a native disclosure only.
- The current genre chip has `aria-current="true"`. `All genres` is not a chip; clearing
  the genre is the existing **All** type chip? No: a separate **All genres** chip is the
  first item, linking to `/browse` with the current `type` preserved and `genre`/`sort`
  dropped. The disclosure is named **More genres** to avoid two controls with one name.
- `GenreSortFilter` is a second `<nav aria-label="Sort genre lists">` with two links:
  **Popular** and **Upcoming**, `aria-current="true"` on the current one. It renders only
  when a genre is selected.
- The heading becomes the genre's `label` (**Sci-Fi**) instead of "Find something to
  watch". The subtitle:
  - popular, both kinds: **Popular sci-fi films and sci-fi & fantasy series.**
  - popular, films: **Popular sci-fi films.**
  - popular, series: **Popular sci-fi & fantasy series.**
  - upcoming, both: **Sci-fi films and sci-fi & fantasy series coming soon.**
- Rail headings:
  - popular: **Popular sci-fi films** / **Popular sci-fi & fantasy series**
  - upcoming: **Sci-fi films coming soon** / **Sci-fi & fantasy series coming soon**
- A one-kind genre names only the rail it has.
- The `SectionId`s are `genre-films` and `genre-series`, so `data-rail` and the arrow ids
  stay unique and readable.

### 6.2 Title page — chips

The existing chip list becomes links where the catalogue knows the genre:

```text
[Science Fiction] [Adventure] [Action]
       ↓
/browse?genre=sci-fi
```

- Same pill shape; a link gains `hover:border-muted hover:text-foreground` and an
  underline on hover, matching the type chips.
- The visible word is TMDB's name from the detail payload. The destination is the canonical
  slug, so a film's **Science Fiction** and a series' **Sci-Fi & Fantasy** meet on one page.
- An unknown genre (no catalogue match) stays a plain `<li>`, not a dead link.
- `data-genre-link="<slug>"` on links for capture.
- The list keeps `role="list"`.

### 6.3 Poster card — one genre

The meta line becomes:

```text
2021 · Film · Sci-Fi
```

- The genre is `title.genres?.[0]` short-labelled through the catalogue, else the first
  `genreIds` entry resolved through the catalogue. No genre → the existing `2021 · Film`.
- Single line, `truncate`/`line-clamp-1`, so the card's reserved height does not change.
- Text only; the card remains one link (D7).
- The card's `aria-label` gains `, Sci-Fi` when a genre is present, so the information is
  not lost to the label override.

## 7. Data contract

### 7.1 `ShelfTitle`

```ts
genres?: string[];      // unchanged: detail names
genreIds?: number[];    // new: list `genre_ids`, or detail `genres[].id`
```

- `toTitle()` reads `genre_ids` (finite integers, deduplicated) and writes `genreIds`.
- `parseTitleDetail()` writes both `genres` names and `genreIds`, aligned when every entry
  has an id; if any id is missing, `genreIds` is omitted and the title page falls back to
  name lookup.
- `mergeTitlePayload()` treats `genreIds` like `genres`: absent means keep, an empty array
  is a confirmed empty answer.
- `isShelfTitle()` is unchanged; `genreIds` is optional and additive.
- `hasDetailPayload()` is unchanged: `genres` remains the enrichment marker. A list payload
  with `genreIds` is still a card, not a detail page.

### 7.2 Row ids and cache

```ts
export type FixedRowId =
  | "trending-week" | "trending-movie-week" | "trending-tv-week"
  | "films-upcoming" | "series-on-air";
export type GenreRowId = `genre:${GenreMedia}:${number}:${GenreSort}`;
export type RowId = FixedRowId | GenreRowId;
```

- No schema change and no migration. `shelf.id` is already text; `EXPECTED_MIGRATION_COUNT`
  stays 6.
- `rowSpecFor(rowId)` returns the fixed `ROW_SPECS` entry or builds a discover spec:

```text
/discover/movie
  with_genres=878
  sort_by=popularity.desc
  include_adult=false
  region=GB
  [upcoming] primary_release_date.gte=<today, UTC YYYY-MM-DD>

/discover/tv
  with_genres=10765
  sort_by=popularity.desc
  include_adult=false
  [upcoming] first_air_date.gte=<today, UTC YYYY-MM-DD>
```

- `limit` is the existing `BROWSE_LIMIT` (12).
- A malformed genus row id throws, like an unknown fixed row; only internal code builds one.
- `getRow`, `readRowSnapshot`, `writeRowSnapshot` and `clearRowSnapshots` need no shape
  change; they already key on the string.
- `SHELF_TTL_MS` (6 h) applies. A stale genre rail keeps its titles and says so.

### 7.3 `getBrowseSections`

```ts
getBrowseSections({
  filter?: BrowseFilter,
  genre?: string | null,
  sort?: GenreSort,
  force?: boolean,
}): Promise<BrowseSection[]>
```

- No `genre` (or an unknown slug): the existing `BROWSE_SECTIONS` table, unchanged.
- A known genre: one section per kind the genre has, narrowed by `filter`:
  - `all` → film and TV rails;
  - `films` → film rail only;
  - `series` → TV rail only.
- An empty array means "this genre has no rail for this kind"; the page renders the
  films-only / series-only panel.
- Each rail resolves through `getRow(genreRowId(...))`, so one dead discover endpoint costs
  one rail, exactly like today.

## 8. Files

| Area | Files |
| --- | --- |
| Catalogue, lookup, copy | `src/lib/genres.ts` (new) |
| URL parsing and hrefs | `src/lib/browse-filter.ts` |
| Types and row ids | `src/server/metadata/types.ts` |
| TMDB parsing and discover spec | `src/server/metadata/tmdb.ts` |
| Section resolution | `src/server/metadata/index.ts` |
| Genre menu and sort switch | `src/components/browse/genre-filter.tsx` (new), `src/components/browse/type-filter.tsx` (unchanged API) |
| Browse page | `src/app/(app)/browse/page.tsx` |
| Title chips | `src/app/(app)/browse/[mediaType]/[tmdbId]/page.tsx` |
| Card genre line | `src/components/poster/poster-card.tsx` |
| Fixtures and evidence | `scripts/seed.mjs`, `scripts/capture.mjs` |
| Tests | `tests/genres.test.ts` (new), `tests/browse-filter.test.ts`, `tests/browse.test.ts` |

## 9. Tests

### 9.1 Pure catalogue and URL (`tests/genres.test.ts`, `tests/browse-filter.test.ts`)

- Every TMDB genre id/name a fixture supplies resolves to a slug and back.
- No duplicate slug; no duplicate id within one media type; every featured slug exists.
- `genreForTitle` resolves Science Fiction 878 and Sci-Fi & Fantasy 10765 to `sci-fi`;
  falls back to a name match; returns null for an unknown id/name.
- Film-only and TV-only genres expose one kind.
- `parseBrowseGenre` accepts a known slug, rejects unknown/empty; `parseGenreSort` defaults
  to popular and rejects unknown.
- `filterHref` composes `genre`, `sort`, `type` and `q`; omits `sort=popular`; keeps the
  genre when the type changes and the type when the sort changes; `withRefresh` keeps both.

### 9.2 Metadata seam (`tests/browse.test.ts`)

- A list item's `genre_ids` becomes `genreIds`; malformed entries are dropped.
- A detail payload writes `genres` and aligned `genreIds`; a missing id omits `genreIds`;
  the merge keeps a cached list when absent and clears it on `[]`.
- `getBrowseSections({ genre: "sci-fi" })` returns two labelled rails and calls
  `/discover/movie` with 878 and `/discover/tv` with 10765, `sort_by=popularity.desc`, no
  date parameter.
- `sort: "upcoming"` adds `primary_release_date.gte` / `first_air_date.gte` with today's
  UTC date.
- `filter: "films"`/`"series"` returns one rail; a film-only genre under `series` returns
  `[]`.
- The cache key is per `(genre, kind, sort)`: a second call makes no request; `force`
  refetches; a failing discover endpoint degrades to the saved rail.
- An unknown genre slug falls back to the fixed rows.
- A malformed genre row id throws instead of reaching TMDB.

## 10. Capture

### 10.1 Fixtures

`scripts/seed.mjs` adds four rows, written before the rich `trending-week` row so its
payloads win for the titles they share:

| Row id | Fixture |
| --- | --- |
| `genre:movie:878:popular` | Sci-fi films: Dune, The Matrix Resurrections, Spider-Man: No Way Home |
| `genre:tv:10765:popular` | Sci-fi series: The Rings of Power, One Piece |
| `genre:movie:878:upcoming` | Sci-fi upcoming films: two titles from `FILMS_UPCOMING_FIXTURES` |
| `genre:tv:10765:upcoming` | Sci-fi upcoming series: two titles from `SERIES_ON_AIR_FIXTURES` |

The existing fixture titles gain `genreIds` aligned with their `genres` names. No new
detail payloads are needed: the evidence opens Dune (already enriched) and The Rings of
Power (already cached).

`seedRows` now reports **9 rows**; the capture's seeded-row assertion moves from 5 to 9.

### 10.2 Assertions

- `/browse?genre=sci-fi` renders exactly two rails, labelled **Popular sci-fi films** and
  **Popular sci-fi & fantasy series**, with the Sci-Fi chip current.
- The sort switch shows **Popular** current; `/browse?genre=sci-fi&sort=upcoming` renders
  the two **coming soon** rails with **Upcoming** current.
- `/browse?genre=sci-fi&type=films` renders one rail; the type chip is current and the
  genre survives.
- A card's meta line on the genre page and the default browse page contains a genre
  (`Sci-Fi`), and no card overflows at 375.
- The title page's **Science Fiction** chip links to `/browse?genre=sci-fi`; **Adventure**
  links to `/browse?genre=adventure`.
- `/browse?genre=banana` renders the default three rails and no genre heading.
- A film-only genre under `type=series` renders the films-only panel, not an error.
- `All genres` disclosure exposes a link to a non-featured genre (`history`).
- Screenshots at 375/900, dark/light:
  `browse-genre-sci-fi-*`, `browse-genre-sci-fi-upcoming-*`, `browse-genre-sci-fi-films-*`,
  `title-genres-*`, `poster-genre-*`.

## 11. Known limitations

- **The catalogue is a snapshot of TMDB's reference data.** A genre added upstream is not
  in the menu or clickable until `src/lib/genres.ts` gains it. Its TMDB name still renders
  on the title page as plain text.
- **TV's vocabulary is broader than film's.** `Sci-Fi & Fantasy` is one TV genre; the
  **Sci-Fi** page's series rail says **sci-fi & fantasy series** rather than pretending
  fantasy is excluded. Adventure, Fantasy, Horror, Romance and Thriller are film-only
  because TV has no honest counterpart.
- **`Popular` is popularity, not a week.** The copy avoids "this week" on genre rails.
- **`Upcoming` is a window, not a calendar.** It is ordered by popularity; no date is
  printed, and `region=GB` on films is the app's language choice, not a promise about UK
  release dates.
- **Genre rails do not paginate.** Twelve titles, like the existing browse rows.
- **Card genre is text.** The card is one link; the title page is the click target.
- **No genre on season/episode pages.**

## 12. Checks

- `npm test`
- `npm run typecheck`
- `npm run build`
- `node .opencode/tools/base.mjs check .`
- `docker compose config --quiet`
- `CAPTURE_PORT=3110 npm run capture`
- Deploy both containers (`:3000` and `:3001`) and verify `/browse?genre=sci-fi` and a
  title chip on the dev instance.

## 13. Evidence

- `docs/evidence/browse-genre-sci-fi-{375,900}-{dark,light}.png`
- `docs/evidence/browse-genre-sci-fi-upcoming-{375,900}-{dark,light}.png`
- `docs/evidence/browse-genre-sci-fi-films-{375,900}-{dark,light}.png`
- `docs/evidence/title-genres-{375,900}-{dark,light}.png`
- `docs/evidence/poster-genre-375-{dark,light}.png`
- `docs/evidence/capture.md` updated with every image.

## 14. As built

**Status:** implemented, reviewed, deployed. Both containers serve it: `:3000` (production
shape) and `:3001` (dev, the instance the user works in).

### Checks (real output)

| Command | Result |
| --- | --- |
| `npm test` | `415 passed`, 36 files |
| `npm run typecheck` | clean |
| `npm run build` | green; every route compiled |
| `node .opencode/tools/base.mjs check .` | `Clean. 61 files` |
| `docker compose config --quiet` | exit 0 |
| `CAPTURE_PORT=3110 npm run capture` | `375/375 assertions passed`; 18 genre screenshots |
| `:3000/api/health`, `:3001/api/health` | 200, `{"ok":true}` each (schema current; no migration added) |
| `:3001/browse?genre=sci-fi` (live TMDB) | `Sci-Fi`; rails `genre-films` / `genre-series`, 12 titles each; `Popular` / `Upcoming` |
| `:3001/browse/movie/438631` (live TMDB) | chips `Science Fiction → sci-fi`, `Adventure → adventure` |
| `:3001/browse?genre=sci-fi` cards | meta lines carry a genre, e.g. `2008 · Film · Action`, `2013 · Film · Adventure` |

### Review

- **Standards axis:** 4 hard findings (three comments falsified by the change, a glossary
  term missing for a shipped surface) and 10 judgement calls. All hard findings fixed; the
  worthwhile smells fixed (see below); the rest recorded as deliberate.
- **Spec axis:** 3 partial requirements, 4 scope readings, 3 implementation bugs. Two of the
  three bugs were real and are fixed; the third was the nested landmark. Everything not
  changed is listed under deviations.
- **Security lens:** **PASS**, no findings. Five claims confirmed contained: the genre slug
  cannot reach `/discover` unwhitelisted (catalogue lookup, then a digit-only row pattern);
  hostile genre payloads cannot corrupt the cache; no unescaped HTML or user-controlled
  `href`; no new endpoint, auth surface or transport; no credential in logs or markup.

### Fixed after review

1. **A chip could mis-link after a merge.** `parseTitleDetail` used to *omit* `genreIds` when
   a detail's names were unaligned with ids; the merge then kept the older list's ids, and
   `titleGenres` paired them to the new names **by position** — so "Science Fiction" could
   link to Action. An unaligned detail now writes an explicit `[]`, which the merge treats as
   a confirmed answer and which makes the name fallback actually run. Regression test added.
2. **Empty subtitle paragraph.** A one-kind genre under the wrong kind filter rendered an
   empty `<p>`; it is now omitted and the panel carries the explanation.
3. **Nested `<nav>`.** The sort switch was inside the genre nav; it is now a sibling landmark.
4. **One kind decision.** `genreKindsFor()` is now the single answer used by the seam, the
   subtitle and the missing-kind panel, so the rows and the sentence cannot disagree.
5. Stale comments corrected (`ROW_SPECS`, `seedRows`, the catalogue header); dead `\d+`
   guard dropped; `GB` hoisted to one `REGION`; `SectionSpec` named; the three copies of the
   chip twine collapsed into `src/components/browse/chip.ts`; `genreHref` lost its unused
   options.
6. Docs: `GLOSSARY.md` gained **Genre**; `docs/notes/capture-harness.md` now says nine rows
   and lists the new evidence; `docs/notes/tailwind-4.md` says `year · type · genre`.

### Deviations from the spec, and why

1. **§10.1 fixture counts.** The spec listed One Piece on the popular series rail and two
   titles on the upcoming one. One Piece's own TMDB genres are `[16, 10759]`, not sci-fi, and
   the only other series fixture is 2022 — which would photograph a 2022 show under **coming
   soon**. The rails are 3/1 and 2/1 instead of 3/2 and 2/2 so the evidence does not contradict
   its own headings.
2. **§6.1 disclosure lists only non-featured genres.** Every catalogue slug still has a path
   and none appears twice; listing the ten featured chips again under "More genres" would be
   noise, not reach.
3. **§6.1 series-only panel.** The films-only panel is implemented symmetrically for the
   reverse case (Kids under Films), with the same title sentence and both links (`type=films`
   / `type=all`, or `type=series` / `type=all`). §5 named only the film example.
4. **§6.3 uncatalogued genre name.** The card prints TMDB's name as text when the catalogue
   does not know it, rather than dropping information it holds. §11 already fixes the card's
   genre as text, and a plain name is the honest form of "unknown".
5. **§8 file plan.** `GenreMedia`, `GenreSort` and `GenreRowId` live in `src/lib/genres.ts`,
   not `src/server/metadata/types.ts`, because the catalogue is the pure, client-safe module
   that both the card and the seam import. The server types import from it.
6. **§8 "TypeFilter unchanged API".** It gained `genre` and `sort` so a type switch keeps the
   genre, which §5 requires.
7. **§10.1 "fixtures gain `genreIds`".** Rings of Power's cached genre names were corrected
   from the film word **Fantasy** to TV's **Sci-Fi & Fantasy** (plus ids), which is what TMDB
   actually returns for a series and what makes its chip a link.
8. **No migration.** `shelf.id` is text, so `genre:<kind>:<id>:<sort>` is a plain string id.

### Evidence

`docs/evidence/capture.md` is the artefact; the genre images are the five sets named in §13.
The 375 dark genre page and the 900 light cut are the two to read first: the menu, the sort
switch, both labelled rails, and the card meta line are all visible in them.
## 15. Addendum - universal cuts and seasonal collections (2026-12-16)

**Supersedes** D4, the URL table in �5, �6.1 copy and �10 where they describe the original
two-rail / `Popular|Upcoming` sort-switch page. The catalogue in �4, the chip rules in �6.2
and the card rules in �6.3 are unchanged.

### 15.1 Council and decisions

A council was held with three seats (Shape `1214#high`, Experience `gemini-4-neon#high`, Risk
`gemini-4-hydrogen#high`). The user settled the shape before implementation:

- **Paired desktop rails:** the lead rail spans the width, the sibling rails sit in two
  columns from 768px up; single column below.
- **Universal cuts only, first:** `Popular / Top rated / Coming soon / Hidden gems`, no
  keyword sub-topic rails.
- **Seasons:** Christmas, Halloween, Valentine's, Summer, each a separate active URL
  `?season=<slug>`; the default `/browse` gains one in-season preview rail.
- No hillclimb run; implement from the council thesis and capture evidence.

### 15.2 Contract as built

- `GenreCut = "popular" | "top-rated" | "upcoming" | "hidden-gems"`.
  - Both-kind genre default: 3 cuts x 2 kinds = 6 rails (`popular`, `top-rated`,
    `hidden-gems`).
  - One-kind genre (or `type=films` / `type=series`): all 4 cuts, including `upcoming`.
  - `?sort=upcoming` stays a narrow deep link: one `coming soon` rail per kind.
  - Row ids remain `genre:<movie|tv>:<tmdbGenreId>:<cut>`.
- **Discover parameters:**
  - popular: `sort_by=popularity.desc`.
  - top rated: `sort_by=vote_average.desc`, `vote_count.gte=100` (+ `vote_average.gte=6.5` on seasons).
  - hidden gems: `sort_by=vote_average.desc`, `vote_count.gte=50`, `vote_count.lte=500`,
    `vote_average.gte=6.5`.
  - upcoming: `sort_by=popularity.desc`, date `gte=<today UTC>`.
  - Films send `region=GB`; all send `include_adult=false`.
- **Sibling dedupe and optional drops:** `resolveSections` removes any title already drawn by
  an earlier rail of the same page (`mediaType:tmdbId`, draw order), and `dropOptional` drops
  empty optional rails, and thin (<3) optional rails when any rail on the page is full.
  `getRow` gained `allowEmpty`; `upcoming` stays required.
- **Season registry (`src/lib/seasons.ts`):** code-owned, UTC inclusive windows:
  Christmas 15 Nov - 5 Jan (wraps the year), Halloween 1-31 Oct, Valentine's 1-15 Feb,
  Summer 1 Jun - 31 Aug. An injectable `now` keeps the seam testable.
  - Row ids: `season:<slug>:<movie|tv>:<popular|top-rated>`; SectionIds
    `season-films-<cut>` / `season-series-<cut>`.
  - Seasonal discover: `with_keywords=<id>` (Halloween 3335, Christmas 207317, Valentine's
    160404, Summer 13088), popular `popularity.desc` + votes >=50 + avg >=5; top rated
    `vote_average.desc` + votes >=100 + avg >=6.5; `region=GB`, `include_adult=false`.
  - A seasonal page draws 4 rails (popular/top-rated x films/series); narrows to 2 with
    `type=films` or `type=series`; hides the genre menu; marks its seasonal chip current.
  - Off season: `getBrowseSections` returns `[]` with no TMDB call; the page shows the
    out-of-season panel (window dates + **Browse everything**) and only active seasonal chips
    render anywhere.
  - Default `/browse` preview: `withSeasonPreview` picks the first active season and
    `filter === "series" ? "tv" : "movie"`, SectionId `season-preview`, label
    `Christmas picks` / `Christmas films` / `Christmas series`; dropped when empty or errored.
- **Subtitle copy:**
  - both kinds: `Popular, top rated and hidden gems in sci-fi films and sci-fi & fantasy series.`
  - one kind: `Popular, top rated, coming soon and hidden gems in sci-fi films.`
  - seasonal both kinds: season tagline (`Films and series for the festive season.`), one
    kind: `<Season> films.` / `<Season> series.`
- **Rail labels:** `Popular sci-fi films`, `Top rated sci-fi & fantasy series`,
  `Hidden gem sci-fi films`, `Sci-fi films coming soon`; seasonal `Popular Christmas films`,
  `Top rated Christmas series` (proper-noun case kept).
- The `Popular|Upcoming` chip row (`GenreSortFilter`, `nav[aria-label="Sort genre lists"]`)
  is removed. `TypeFilter` gains `season`; `GenreFilter` gains `season` and `showMenu`;
  new `SeasonFilter` (`nav[aria-label="Seasonal collections"]`).
- `filterHref` order is `type`, then `season` (preferred over `genre`/`sort`), then
  `sort=upcoming`, then `q`.

### 15.3 Capture and fixtures

- `seedRows` now writes **17 rows**: the original 9 plus 4 new genre rows
  (`genre:movie:878:top-rated`, `genre:tv:10765:top-rated`,
  `genre:movie:878:hidden-gems`, `genre:tv:10765:hidden-gems`) and 4 Christmas rows
  (`season:christmas:{movie,tv}:{popular,top-rated}`). Fixtures use verified TMDB poster
  paths and are disjoint across sibling cuts so dedupe cannot shorten a rail.
- The capture branches on the run's UTC date for the seasonal assertions: in season it
  asserts the four seasonal rails (6/3/3/3 cards), the film-narrowed two rails and the
  default `Christmas picks` preview; off season it asserts the closed-window panel.
  It always checks the active seasonal chip set, that a closed slug makes no TMDB request,
  and that `More genres` reaches a non-featured genre from a genre page.
- New evidence: `browse-season-christmas-{375,900}-{dark,light}.png`,
  `browse-season-christmas-films-{375,900}-{dark,light}.png`; updated
  `browse-genre-sci-fi-*` (6 rails, paired at 900) and `browse-genre-sci-fi-films-*`
  (4 rails). `docs/evidence/capture.md` is regenerated by the run.

### 15.4 Checks

- `npm test`: 62 files / 697 tests passed.
- `npm run typecheck`: clean.
- `npm run build`: green; every route compiled.
- `node .opencode/tools/base.mjs doctor .`: No errors.
- `node .opencode/tools/base.mjs check .`: Clean, 61 files.
- `CAPTURE_PORT=3110 node scripts/capture.mjs --no-build`: **429/429 assertions passed**
  (captured 2026-12-16, Christmas active).
