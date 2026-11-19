# Lane 3, slice 1 — Browse rails

**Type:** lane slice spec
**Status:** built and gated — `perception` 8/10, SHIP (2026-11-19)
**Parent:** the lane-3 handoff (2026-11-19), "Recommended order" item 1 — browse rails
**Rubric:** `perception`, target **8**. Floor: `npm run build`, `npm test`
**Verify:** seam `verify.capture` (`npm run capture`), widths 375/900 × light/dark

## 1. Goal

Make the lists shorter and give the reader one control to cut them by kind.

Today `/browse` renders **48 posters in three stacked walls** — "Popular this week" is the
shelf's 24-item row (it ignores the 12-item browse cap), then two 12-item rows — roughly six
screens at 900 ([browse-900-light.png](../../../docs/evidence/browse-900-light.png)). Home `/`
renders one 24-item wall. A person asked to see "some recommendations" has to scroll past
everything to see what else is on offer.

After this slice, both pages show **three horizontal rails and a kind filter**, and the whole
page is about one screen of rows.

## 2. Decisions

Settled with the user before any code, on `06db81e`.

| # | Decision | Chosen | Why (one line) |
| --- | --- | --- | --- |
| R1 | Rail shape | **Horizontal scroll rails, no JS** — one row of 2:3 cards, native scroll-snap, the third card visible edge-on | The complaint is length; a rail makes 43 titles one row each, and a native scroller needs no client island, so the URL stays the only state (lane 1, D1-A). |
| R2 | Filter placement | **One filter for the page**, as three links above the rails | A per-section filter would be a control that does nothing on the two single-type rows (§3); one control reaches the same result: under Films the Series row is gone. |
| R3 | Filter mechanism | **URL state** — `?type=films` / `?type=series`, absent = all; links with `aria-current` | Same seam as `?q=` and `?page=`: a link is shareable, restores on Back, and works with JavaScript off. |
| R4 | Filter vocabulary | **All · Films · Series** | Matches the words already on the cards and the title page (`2021 · Film`, `Series`). |
| R5 | Where rails apply | **Both `/` and `/browse`** | User decision: home should offer the same three lists, so a person wanting recommendations lands on them. |
| R6 | Re-sourcing | **Popular re-sources to `/trending/movie/week` and `/trending/tv/week`; the two single-type rows are hidden rather than filtered** | Honest data: those two rows have no counterpart in the other kind, and re-labelling them would be the lie. |
| R7 | Home's state | **Home reads the same sections as browse**; its search narrows across all rails | One seam, one empty story, and the shelf's 24-title wall search becomes a 43-title search. |
| R8 | Council | **Skipped** (user decision) | The decision set is the four axes above; the handoff already called this the smallest slice. |

## 3. The data problem that shaped R2/R6

`ROW_SPECS` today (`src/server/metadata/tmdb.ts:154`):

| Row | Endpoint | Kinds |
| --- | --- | --- |
| `trending-week` | `/trending/all/week` | mixed — the only row a kind filter can act on |
| `films-upcoming` | `/movie/upcoming` | films only; TMDB has no "shows in cinemas" |
| `series-on-air` | `/tv/on_the_air` | series only; TMDB has no "films airing" |

So a **per-section** combined/films/series control would be live on one row and inert on two.
Two honest shapes existed: redefine the sections as topics that exist in both kinds (Top rated,
Coming soon via `/discover/tv`) and merge two calls per combined section — 6–9 cache rows, a
merged-order rule, three URL params — or **one page-level filter over re-sourced rows** (R6).
The first is a data-model change wearing a UI change's clothes; this slice takes the second.

## 4. Sections per filter

| Filter | Rails, in order | Source row | Cap | Label |
| --- | --- | --- | --- | --- |
| (all) | popular | `trending-week` | 24 | Popular this week |
| | cinemas | `films-upcoming` | 12 | Films in cinemas soon |
| | airing | `series-on-air` | 12 | Airing this week |
| films | popular | `trending-movie-week` *(new)* | 24 | Popular films this week |
| | cinemas | `films-upcoming` | 12 | Films in cinemas soon |
| series | popular | `trending-tv-week` *(new)* | 24 | Popular series this week |
| | airing | `series-on-air` | 12 | Airing this week |

`RowId` gains `trending-movie-week` and `trending-tv-week`. `shelf.id` is already a text
primary key, so **no migration** — these are two new snapshot rows.

`BrowseSection` replaces `BrowseRow`: `id` is the topic (`popular` | `cinemas` | `airing`, used
for keys and heading ids), because the cache row behind `popular` now changes with the filter.
`getBrowseRows()` becomes `getBrowseSections({ filter, force })`.

## 5. Copy

One helper (`src/lib/browse-filter.ts`) owns the sentence for each filter so home and browse
cannot drift:

| Filter | Subtitle |
| --- | --- |
| all | Popular on TMDB this week, plus what's in cinemas soon and what's still airing. |
| films | Popular films this week, plus what's in cinemas soon. |
| series | Popular series this week, plus what's still airing. |

Home keeps its heading ("What are we watching next?") and appends **Browse all** to the
subtitle; browse keeps "Find something to watch" and its existing line's shape.

Home's empty and failure notices lose the word *shelf*, which no longer exists:

| Today | After |
| --- | --- |
| The shelf is empty. | The lists are empty. |
| TMDB fills the shelf. | TMDB fills these lists. |
| The shelf couldn't reach TMDB. | The lists couldn't reach TMDB. |
| Showing the shelf we saved earlier — TMDB didn't answer just now. | Showing the lists we saved earlier — TMDB didn't answer just now. |

`emptyLine(state, isAdmin)` (the thesis line under the h1) is unchanged: it is about requests,
not about the lists, and it was scored at 8/10 twice.

Chips read **All**, **Films**, **Series**; the group is a `nav` labelled *Filter by type*, and
the current chip carries `aria-current="true"`. Unknown `?type=` values render All; no redirect.

## 6. What changes, file by file

| File | Change |
| --- | --- |
| `src/server/metadata/types.ts` | `RowId` + 2; `BrowseSection` replaces `BrowseRow` |
| `src/server/metadata/tmdb.ts` | `ROW_SPECS` + 2 (`/trending/movie/week`, `/trending/tv/week`); `SECTIONS` table mapping filter → rows + labels |
| `src/server/metadata/index.ts` | `getBrowseSections({ filter, force })` replaces `getBrowseRows`; `getShelf` deleted (its callers move to `getRow("trending-week")`) |
| `src/lib/browse-filter.ts` *(new)* | `BrowseFilter`, `parseBrowseFilter(raw)`, `filterHref({ path, filter, q })`, `subtitleFor(filter)` — pure, no server imports |
| `src/components/poster/poster-rail.tsx` *(new)* | One rail: heading, per-row note, focusable `role="region"` scroller, `snap-x` list |
| `src/components/poster/poster-row.tsx` | deleted (replaced by `poster-rail.tsx`) |
| `src/components/poster/poster-rails.tsx` *(new)* | The rails block both pages render; owns the per-page priority rule |
| `src/components/browse/type-filter.tsx` *(new)* | Three links, current one marked; no client JS |
| `src/app/(app)/browse/page.tsx` | filter param, chips, rails; chips hidden while a search owns the page |
| `src/app/(app)/page.tsx` | three sections instead of one wall; chips; search narrows every rail; state notices derived from the row set |
| `src/app/(app)/shelf-search.tsx` | keeps `?type=` in its href; nothing else |
| `scripts/seed.mjs` | 5 rows seeded; 4 TV titles added to `SHELF_FIXTURES`; `TRENDING_TV_FIXTURES` (12); `TRENDING_MOVIE_FIXTURES` = the movie half of `SHELF_FIXTURES` |
| `scripts/capture.mjs` | §7 |
| `scripts/live-tmdb.mjs` | one copy check follows the new subtitle |
| `tests/browse.test.ts`, `tests/browse-filter.test.ts` *(new)*, `tests/tmdb.test.ts`, `tests/settings.test.ts` | seam + URL + rung coverage |

**Rail geometry.** Card `8.5rem` wide below `sm`, `10.75rem` from `sm` up; `gap-4` / `sm:gap-5`;
scroll container `overflow-x-auto snap-x snap-mandatory` with `scroll-px-4` so a snapped card
never touches the edge. Measured intent: 2.3 cards visible at 375 (343px of content), 4.6 at 900
(852px). `PosterCard` is untouched: the wall sizes it by grid, the rail by a child selector on
the list, which is the one place the width is decided.

**Keyboard.** The scroller is a tab stop (`role="region"`, `aria-labelledby` its heading) so
Arrow keys scroll the rail without entering the cards; cards stay individually focusable and the
browser scrolls a focused card into view. No `inert`, no roving tabindex, no JS.

**Rejected on the way:** a mask or gradient fade at the rail's right edge (it would fade the
focus ring and needs a token in both themes — the third card's edge is the affordance), and
prev/next buttons (a client island, and 12–24 items do not need one).

## 7. Evidence

Assertions before pixels, as lane 2 established.

**Changed (existing suite):**

1. "browse shows the three named rows" → three named **rails**; plus one assertion per filter.
2. "every browse row renders its titles ≥12" → per state: all `19 / 12 / 12`, films `15 / 12`,
   series `12 / 12`.
3. "every browse poster sits in a 2:3 box" → unchanged in meaning, now inside a rail.
4. "browse cards link to their title pages" → 43 under all; films `≥27` all `/movie/`; series
   `≥24` all `/tv/`.
5. "only the first row loads posters eagerly" → first rail 4 eager, every other rail 0.
6. the home wall assertions: 43 posters; captions share one baseline **within each rail**
   (3 rows at 375, not 4); CLS unchanged.
7. keyboard passes on `/` and `/browse` raised from 40/60 to 80 stops (43 card links + 3 rail
   regions + 3 chips).

**New:**

8. every rail has more to see: `scrollWidth > clientWidth` at both widths, and the document
   itself does not overflow (the existing matrix check).
9. the third card is partly visible at 375 (2 fully, 1 clipped) — the peek that says "swipe".
10. a focused rail scrolls on ArrowRight with `scrollLeft > 0`.
11. exactly three chips, exactly one `aria-current="true"`, and the Films chip's href is
    `/browse?type=films` on browse and `/?type=films` on home.
12. films state: every card's link is `/browse/movie/…`; series state: every one is
    `/browse/tv/…` — the filter is proven on the data, not the heading.
13. `?type=banana` renders All and returns 200.
14. a search owns browse: no rails and no chips while `?q=` is set (the existing "search owns
    the heading" claim, extended to the rows).
15. home's search narrows across every rail: `?q=dune` leaves 1 card in 1 rail and reads
    "1 title matches"; a rail with no match is gone, not empty.
16. one failing row keeps its note under its own heading while its siblings render.

**Shots** (in `docs/evidence/`):

- `shelf-{375,900}-{light,dark}` — home, three rails (existing names, new content)
- `shelf-films-375-dark`, `shelf-films-900-light` — the filter on home's URL too
- `browse-{375,900}-{light,dark}` — all three rails
- `browse-films-{375,900}-{dark,light}`, `browse-series-{375,900}-{dark,light}` — both filters,
  both widths, both themes
- `browse-rail-focus-375-dark`, `browse-rail-focus-900-light` — a rail focused and scrolled,
  ring visible
- `browse-partial-375-dark`, `browse-partial-900-light` — one row failed, note under its heading

The run must stay green end to end; `npm run capture` fails on the first red assertion.

## 8. Risks, and what would refute this

- **43 tab stops on a page** is a real cost of rails-that-hide-nothing. If the keyboard report
  reads as a wall of poster links, the answer is per-rail grouping later, not `inert` CSS magic.
- **Carousel blindness** — content hidden behind a horizontal scroll gets less attention than a
  wall. The peek and the scrollbar are the mitigation; if the gate reads the rails as "more
  hidden than shown", the fix is fewer items per rail, not a bigger card.
- **Two near-identical pages.** Deliberate for one slice. Browse is where the user's next
  additions land (genre rails, highest-rated from recent requests), so the duplication has an
  expiry.
- **The filter proves nothing on two of three rows** by construction (R6). If the gate reads
  Films/Series as "the same page with a row removed", the honest answer is the per-section
  re-sourcing in §3 — a bigger slice, not a patch to this one.
- **Copy churn on a scored surface.** Four home strings change noun. If the gate scores the
  notices lower than before, revert the noun and keep the rails.

## 9. Out of scope

- Genre rails, "highest rated from your last requests", or any new TMDB endpoint beyond the two
  trending variants. The user named these as browse's next increment; they need their own
  sourcing decision.
- Title-page cast and trailer (slice 2); TV seasons and episodes (slice 3); the settings admin
  panel (slice 4).
- A per-section kind filter (§3). Client-side rail scrolling controls. Infinite scroll.
- Changes to the request chip, `/requests`, or the arr path; lane 2 is closed at 8/10.

## 10. Done when

Both pages show three rails at 375 and 900 in both themes with no page overflow and no layout
shift; the kind filter changes the rows, the labels, the copy and the data, from the URL, in
one navigation, with no JavaScript; the keyboard pass shows a ring on every stop and proves a
rail scrolls from its own focus; `npm run build` and `npm test` are green; `npm run capture`
passes every assertion in one run and writes the shots above; `/code-review` is clean; and the
`perception` gate scores **8 or above** on those images.

## 11. As built (2026-11-19)

Built as decided, with these corrections and deviations worth knowing before the next slice:

- **`shelf-films-375-dark.png` was briefly the Series cut.** The shot was taken after the
  `?type=series` assertion, so the file said films and the picture said series. The run now
  navigates to `/?type=films` before that shot; the 900-light one was already films.
- **Keyboard cap raised to 100, not 80.** A rail page is 55 stops at `/` and 54 at `/browse`,
  and a capped pass silently records a half-page as clean. The floor is now an assertion:
  both list pages must record at least 49 stops.
- **"1 title match", not "1 title matches".** The spec quoted the old wall's grammar; the
  rendered sentence is correct for one match, and the capture tests the rendered words.
- **No `scroll-px-4`.** The rail's scrollport already starts at the page's content edge (the
  page owns `px-4`/`sm:px-6`), so scroll padding would inset a snapped card inside the rail and
  misalign it with the heading. `snap-x snap-mandatory` moved from the inner `ul` (which is
  `w-max` and does not scroll) to the scroller, where it takes effect; cards keep `snap-start`.
- **`BROWSE_SECTIONS` lives in `metadata/index.ts`, not `tmdb.ts`.** The endpoint table stays
  label-free; the filter → row + label table is the seam's, next to `getBrowseSections`.
- **`withRefresh`, the hidden `type` input and `clearRow` were added** beyond §6's list. Without
  them a retry widens a filtered page to All (the helper's own comment forbids it), a GET form
  drops `?type=` on submit, and the partial-rail state cannot be produced without an unreachable
  network.
- **Chips survive a search on home, and a failure on both pages.** Home's search narrows the
  rails rather than replacing them, so its chips keep the query; browse's search owns the page,
  so its chips go. Chips are offered whenever a cut other than All could answer — including
  when the current cut's rows both failed, where they are the way back.
- **A home search that matches nothing no longer borrows the empty-shelf panel or thesis line.**
  The lists are not empty; the query just missed them. The subtitle keeps describing the lists,
  and the "Nothing matches" line carries the answer. This is the guard the wall had
  (`showEmpty = !hasWall && !query`) and the first rails rewrite dropped.
- **A fresh, empty rail says "TMDB had nothing to show in this list."** It used to fall through
  to the failure note; `getRow` cannot currently return fresh-with-zero-titles, so this is a
  guard rather than a photographed state.

## 12. Gate

**Rubric:** `perception`. **Target:** 8. **Score:** **8/10 — Clean & Clear**. **Verdict:**
`SHIP` (2026-11-19).

Evidence: one `npm run capture` on the standalone build, **203 PASS / 0 FAIL**, 109 shots;
`keyboard.md` records 55 stops on `/` and 54 on `/browse`, every one ringed, rail scroll
`scrollLeft 0 → 152`. Floor: `npm run build` pass, `npm test` 21 files / 209 tests pass,
capture exit 0.

Two named flaws keep it off 9, and both are accepted as nits rather than fixed in this slice:

1. Browse's **"← Browse the lists"** link hard-codes `/browse`, so a search begun under Films
   returns to All. The way back should carry `?type=`, as the chips do.
2. When one rail fails, the reason is said twice: the rail's precise "TMDB didn't answer just
   now." and the page foot's "Some lists may be out of date", which implies the two fresh
   rails are stale too. One sentence naming the failed list would be enough.

Neither sits on the primary path; the next slice that touches browse should take the first.