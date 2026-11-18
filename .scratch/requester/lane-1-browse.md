# Lane 1 — Browse & discovery

**Type:** lane spec (the next unit after the foundation spec)
**Status:** implemented, 2026-11-18 — decisions recorded in §10, as-built notes in §9
**Parent:** [spec.md](./spec.md) §11 · **Council lane:** 1 of 4, [council.md](./council.md) §8
**Rubric:** `perception` (the seam's default) on every rendered surface this lane adds
**Floor:** `npm test`, `npm run build` — green after every commit
**Write scope (from the council):** `src/app/(app)/browse/**`, `src/server/metadata/**`,
`src/components/poster/**`, `src/server/db/schema/media.ts`

## 1. Goal

A signed-in user can find any film or series by name, see what is in cinemas soon and what is
still airing, and open a title to learn enough to decide — on a phone at 375, in both themes,
without the shelf's first-paint property regressing.

The shelf answers "what is popular this week". It cannot answer "is *Dune* on here" unless the
title happens to be in the 24 trending items, and its search field filters only the wall already
on screen (ADR 0003 says so explicitly). Lane 1 closes that gap without touching the surface that
already scores 8/10.

## 2. What lane 1 ships, and what it does not

**Ships** (council §8, lane 1 "Poster wall, search, detail page, upcoming/returning rows"):

1. A browse page with curated discovery rows, each row cached and independently fallible.
2. Catalogue search against TMDB, with a page of results and a "more" link.
3. A detail page per `(mediaType, tmdbId)` with the fields a person needs to decide.
4. Cards link to their detail page; the shelf gains that link too, without changing its layout.

**Does not ship** (each is another lane's, and none may be smuggled in as a stub):

- **The Request action and status chips.** Lane 2. The detail page reserves the place where the
  action lands; it ships no dead button, no disabled "Request" and no placeholder chip.
- **Quality profile, root folder, Radarr/Sonarr calls.** Lane 2.
- **User management, connection-test UI, settings depth.** Lane 3.
- **Filters (genre, year, rating), "because you watched", recommendation engine, infinite scroll.**
  Each is additive later; none is in the council's lane-1 deliverable.
- **Any new provider.** TMDB only, behind the existing adapter (spec §2).
- **A background refresh job.** Rows are fetched on read with a TTL, like the shelf (spec §2).

## 3. Where the tree is, so this spec does not plan against a memory

| Fact | State on `2443e6b` |
| --- | --- |
| Home `/` | `src/app/(app)/page.tsx`: one trending wall, 24 titles max, server-rendered from `shelf` + `media_cache`, 6h TTL, stale-on-error, unconfigured/empty states |
| Search today | `shelf-search.tsx` GET form to `/?q=`; `page.tsx` filters the loaded wall in memory. No TMDB search call exists |
| `src/app/(app)/browse/**` | does not exist |
| Metadata seam | `metadata/index.ts` (`getShelf`), `tmdb.ts` (trending only, both credential shapes), `cache.ts` (snapshot + per-title payload), `types.ts` (`ShelfTitle`) |
| Schema | `media.ts` owns `media_cache` (PK `tmdbId, mediaType`) and `shelf` (`id` text PK, `items`, `fetchedAt`) |
| Capture | `npm run capture` = 54 assertions, 22 shots, self-seeded fixtures (`SHELF_FIXTURES`, 15 titles) against the real standalone build on `:3100` |
| Live TMDB | credential in `data/dev/requester.db`; `scripts/live-tmdb.mjs` proves trending through the proxy on a real compose stack (12/12) |

Two consequences:

- `shelf` already has a text primary key, so **multiple rows need no migration** — row ids like
  `trending-week`, `films-upcoming`, `series-on-air` are new rows in a table that already
  models them. What does need deciding is the *detail* payload (D4).
- The shelf at `/` is the surface that just reached 8/10 with 54 assertions behind it. Lane 1
  adds a link to its cards and otherwise leaves it alone. **Making `/` the multi-row browse page
  is a different option (D1-D), not an obvious improvement**, and it puts those assertions at
  risk.

## 4. Decisions this lane must take

The user picks these before any code. Each option is a coherent bundle, not a menu of parts.

### D1 — How search state travels

| | Shape | Trade-off |
| --- | --- | --- |
| **A** | **URL is the state.** `/browse?q=…&page=2` is an RSC page; submit navigates; the server searches, caches, renders. No client data fetching. | Cheapest, matches ADR 0003's rule ("server renders data, client owns query state") and the written RSC risk mitigation. Costs type-ahead: every search is a navigation (local: ~100 ms; over a proxy: a round trip). Deep links, back button and shareability come free. |
| **B** | **Client type-ahead.** Rows stay RSC; a client component debounces keystrokes into `/api/browse/search` and renders results in place. | Instant feel. Costs a second data path and a JSON DTO, plus debounce, abort-on-new-keystroke, race handling and per-keystroke loading/error UI — the exact RSC/client seam the council flagged as lane 1's risk. More capture states to keep honest. |
| **C** | **Hybrid.** Page 1 server-rendered from the URL; a client "load more" appends further pages through a server action. | Best of both on paper, and the URL still deep-links. Costs two render paths for one list, pagination state that must agree between server and client, and the largest test surface of the three — for a family app whose searches are rare. |
| **D** | **No browse route.** Rows move onto `/` and search keeps filtering the loaded wall. | Smallest diff and no new nav. But it does not deliver the council's "search" (a TMDB catalogue search), and it changes the 8/10 surface, putting the 54 capture assertions at risk. |

**Recommendation: A.** It is the only option whose data path is identical for a first paint, a
deep link and a back-button restore — so the capture harness, the guard and the tests all cross
one seam. A type-ahead (B) or pagination (C) can be added later *behind the same URLs* without
re-cutting the route.

### D2 — Which discovery rows

| | Rows | Trade-off |
| --- | --- | --- |
| **A** | Trending this week · Films in cinemas soon (`/movie/upcoming`) · Airing this week (`/tv/on_the_air`) | Exactly the council's "upcoming/returning". Three upstream calls on a cold render, three cache rows, each independently stale-able. |
| **B** | Trending + search only | Least to build; drops the council's upcoming/returning half, and the page is then a search box over one wall. |
| **C** | A + Popular films + Top-rated series | Fuller "discovery" read; two more upstream calls and two more rows to capture at 375 and 900, for little the thesis asks for. |

**Recommendation: A.** It delivers the named deliverable with the fewest rows that still read as
discovery, and `.env`-less offline degrade is per-row, so one dead endpoint costs one shelf.

### D3 — What the detail page shows, and how it is cached

| | Shape | Trade-off |
| --- | --- | --- |
| **A** | **One enriched fetch, merged into the existing row.** `/movie|tv/{id}` with `append_to_response=credits`; the payload is written as a superset of the card fields, so `media_cache` stays one row per title and the card read path is unchanged. | No migration. One TTL for card and detail (6h). Merge, never replace, so a detail response cannot strip a card field. |
| **B** | **A second payload kind.** Add `kind` to `media_cache` (PK `tmdbId, mediaType, kind`) or a `media_detail` table. | Independent TTLs and clean separation. Costs a migration in a lane that otherwise needs none, and two reads to build a card that already had the fields. |
| **C** | **Cache-only.** The detail page renders what the list payload already holds (overview, year, vote, backdrop). | Zero new upstream calls; but no runtime, genres, cast or season count, which is most of why a person opens a title. |

**Recommendation: A.** A title's payload becomes cumulative: lists write the card fields, a detail
visit enriches them, and every reader sees the same shape.

### D4 — Search result caching

**Recommendation: do not persist search responses in v1.** Queries are unbounded, so a cache keyed
by query is an unbounded table with a TTL nobody will tune. The detail read is what was worth
caching, and it already is. Revisit only if a measured repeat-search rate says otherwise; the
decision is recorded here so the next session does not "helpfully" add it.

## 5. Architecture and seams

```
src/
  app/(app)/browse/
    page.tsx                      rows + search state from the URL (RSC)
    search-results.tsx            the result list, or the "no match" state (RSC)
    [mediaType]/[tmdbId]/page.tsx detail page (RSC), params validated
  server/metadata/
    index.ts                      the seam's one interface (see below)
    tmdb.ts                       trending today; gains search, upcoming, on-the-air, detail
    cache.ts                      row snapshots; gains per-row ids and detail merge
    types.ts                      ShelfTitle gains detail fields (all optional)
  components/poster/
    poster-card.tsx               gains a link to the detail page
    poster-wall.tsx               gains an optional `priority` for the first row
    poster-row.tsx                one titled row for browse
```

**The interface stays small** — callers (pages, tests) learn four functions:

```ts
getShelf({ force }): Promise<ShelfResult>                       // exists, unchanged
getBrowseRows({ force }): Promise<BrowseRows>                   // per-row state, never all-or-nothing
searchTitles({ query, page }): Promise<SearchResult>            // empty query short-circuits, no call
getTitleDetail({ mediaType, tmdbId }): Promise<DetailResult>    // card fields guaranteed present
```

Inside that interface: credential choice, URL building, the 8-second timeout, `redirect: "error"`,
per-row TTL, stale-on-error, payload validation and the merge rule. No caller builds a TMDB URL,
sees a credential, or knows a row id. That is the depth this lane must preserve — the shelf's
`getShelf` already has it, and a browse page that assembles its own fetch would delete it.

**Boundaries:**

- **Server renders data, client owns query state.** In option A there is no client data code at
  all beyond the existing pending-state search form; the URL is the only query state. A new route
  handler under `/api/browse` is **not** part of option A.
- **Fixed origin, never a caller-supplied URL.** Search, rows and detail all rebuild
  `https://api.themoviedb.org/3/...`; the query is a `URLSearchParams` value, the detail params are
  validated integers/enums. The proxy's SSRF model is untouched.
- **Never log a request URL.** A v3 credential travels in the query string; the existing
  "reason only" logging rule applies to every new call.
- **Lane-scope crossings, named rather than silent.** Each was measured, not assumed:
  - `src/app/(app)/page.tsx` — the shelf gains an inline "Browse all" link and a
    "Search all of TMDB" action in its existing narrow-search row. No heading, card or baseline
    moved; the 54 shelf assertions pass unchanged.
  - `src/components/app-nav.tsx` — a comment only, recording **why there is no Browse item**:
    measured at 375, the account name shrank to 22px, which regresses the task-3 fix. It is not
    worth a nav item.
  - `src/server/settings/tmdb.ts` — saving a key now calls `clearRowSnapshots()`, because a new
    key invalidates every row, not just the shelf's.
  - `scripts/seed.mjs`, `scripts/capture.mjs`, `tests/browse.test.ts` — fixtures, assertions and
    the lane's tests.

## 6. Data model

`media.ts` (lane-owned) is the only schema file this lane may edit.

| Change | Needed by | Note |
| --- | --- | --- |
| No new table for rows | D2 | `shelf`'s text PK already models `trending-week`, `films-upcoming`, `series-on-air` |
| `media_cache` payload gains optional detail fields | D3-A | `mediaType`, `tmdbId`, poster/title/year stay required; detail fields are additive and optional, so an old payload stays valid |
| No search cache | D4 | recorded so it is not added by habit |

If D3-B is chosen instead, this section becomes a migration in `drizzle/` and the capture fixture
writer in `scripts/seed.mjs` grows a second payload kind.

## 7. Evidence that counts as done

**Floor (every commit, real output reported):** `npm test`, `npm run build`, `npx tsc --noEmit`,
`node .opencode/tools/base.mjs check .`, `node .opencode/tools/base.mjs doctor .`.

**Unit tests (Vitest), new in `tests/`:**

1. Search with an empty/whitespace query makes **no** upstream call and returns an empty result
   with no error state.
2. A search page above TMDB's cap is clamped before the request, not after.
3. A malformed search/detail payload is dropped or defaulted field by field — never thrown.
4. Both credential shapes are exercised on the new endpoints (bearer header, `api_key` param).
5. Row cache: two rows are independent (one fresh, one stale ⇒ the stale one refetches, the fresh
   one does not).
6. A failing row degrades to its last snapshot while its siblings render.
7. `getTitleDetail` on a title with card fields only returns a valid card payload (merge, not
   replace).
8. Detail route params: `mediaType` outside `movie|tv` or a non-integer id is a 404 before any
   fetch.
9. No new log line contains a request URL (the existing secret-leak test's shape, extended).

**Capture (`npm run capture`), added assertions and shots:**

- Browse at 375 and 900, light and dark: rows render, every poster box is 2:3 within 0.01, no
  horizontal overflow.
- Search results render for a fixture query, and the zero-match state names the query.
- The detail page at 375 and 900, light and dark: no overflow, the poster box holds 2:3, the
  metadata rows share one baseline.
- Search is still a real GET form: with JavaScript disabled the URL updates and the server renders
  results (asserted structurally, not by prose).
- `keyboard.md` gains a browse pass and a detail pass, every stop ringed.
- The shelf's existing 54 assertions still pass unchanged (the link wrapper must not move a
  baseline or a box).

**Live TMDB (paid, because the credential now exists):** `scripts/live-tmdb.mjs` gained a browse
pass — the three rows, one search, and the title page the first result opens — run against a
disposable compose stack on `:3010`. **Ran 2026-11-18: 24/24** (12 shelf + 12 lane 1), recorded in
[docs/evidence/live-tmdb.md](../../docs/evidence/live-tmdb.md) with the run log and the screenshots.
The stubbed transport still owns the deterministic assertions; this proves the URLs and parsing
against the real service. What it cannot prove is a second theme — the live pass is dark only.

**Gate:** `perception`, target 8, scored on the captures above plus a keyboard read-through. The
scorecard is the only iterate/stop signal; a green floor does not earn a ship.

## 8. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| RSC/client thrash (the council's named lane-1 risk) | D1-A: one data path; the URL is the only query state; no `/api/browse` |
| The 8/10 shelf regresses | `/` keeps its structure; only the card gains a link; the existing 54 assertions run unchanged on every capture |
| A cold render fans out to four upstream calls | Rows fetched in parallel, 6h TTL each, per-row failure isolation, one credential read per request |
| Search input becomes an SSRF or log-leak channel | Fixed origin, `URLSearchParams`, closed page bound, never log the URL |
| Unbounded cache growth from search | D4: do not persist search responses |
| TMDB 404 on a title that vanished | Detail page renders a plain "we can't find this title" card, 404 status, no upstream retry loop |
| Row ids drift from `scripts/seed.mjs` | The same rule the shelf already uses: the literal lives in both places and the capture count is what catches a mismatch |
| Any signed-in user can bypass the row TTL with `?refresh=1` | **Accepted, and not new:** the shelf shipped `/?refresh=1` in task 3 and the exposure is identical — three TMDB calls per request, no write, no data exposure. The audit raised it as low. If a key ever runs out of quota, rate-limit or admin-gate *both* triggers together rather than only the new one. |
| Uncached search calls TMDB on every render | **Accepted by D4.** Bounded by the page clamp and the query length, and it is what "search" means here; a cache keyed by query is the unbounded table D4 refused. |

## 9. Commit plan (as built)

The plan was three slices ordered "detail → rows → search". That order does not survive contact
with the links: the detail page's back link points at `/browse`, and a browse row's card points at
a detail page, so whichever lands first ships a dangling link. The slices were cut along the seam
instead — server, surface, harness — which keeps every commit atomic *and* keeps every commit's
links resolvable by the time the surface is user-reachable.

1. **`metadata`: rows, search and detail behind one interface.** `types.ts`, `tmdb.ts`,
   `cache.ts`, `index.ts`, `settings/tmdb.ts` (`clearRowSnapshots` on key save) and
   `tests/browse.test.ts`. No UI change; 150 tests prove the seam.
2. **`browse`: the page, the rows, the title page and tappable cards.** `browse/**`,
   `poster-row.tsx`, `poster-card.tsx` (one link per card), `poster-wall.tsx` (`priority`),
   the shelf's two entry points, and the `app-nav.tsx` comment that records why there is no nav
   item. All links resolve inside this commit.
3. **`capture`: cover the new surfaces.** Row fixtures in `scripts/seed.mjs`, the search stub and
   the browse/title/search assertions in `scripts/capture.mjs`, the regenerated `docs/evidence/`.

The spec and this record travel with commit 3, since the evidence they point at is produced there.

## 10. Decision

**Status:** decided by the user on 2026-11-18, before any code.

- [x] **D1: A — URL is the state.** `/browse?q=…&page=N` is an RSC page; search is a real GET
      form; no `/api/browse` route and no client data fetching.
- [ ] D1: B — client type-ahead
- [ ] D1: C — hybrid load-more
- [ ] D1: D — no browse route
- [x] **D2: A — trending, films in cinemas soon, returning series.** Row ids
      `trending-week` (reused from the shelf), `films-upcoming`, `series-on-air`.
- [ ] D2: B — trending + search only
- [ ] D2: C — five rows
- [x] **D3: A — one enriched fetch merged into the card row.** `append_to_response=credits`;
      no migration; merge, never replace.
- [ ] D3: B — second payload kind
- [ ] D3: C — cache-only detail

**D4 (search caching) confirmed by default:** search responses are not persisted. The user left
this as taken; changing it needs a measured repeat-search rate, not a hunch.

## 11. As built — deviations worth knowing

- **`media.ts` is untouched.** D3-A landed exactly as planned: no migration, no new table. Row ids
  are literals in `tmdb.ts` (`ROW_SPECS`), the sole definition; `scripts/seed.mjs` mirrors them, and
  the capture count is what catches a drift.
- **`TMDB_API_ROOT` exists so capture can point at a stub.** The default is unchanged
  (`https://api.themoviedb.org/3`); `scripts/capture.mjs` sets it to a local server that answers
  `/search/multi` and 404s everything else. That is what makes search's zero-match and
  malformed-result branches deterministic instead of a bet on Dune's current page count.
- **The row label is "Airing this week", the id is `series-on-air`.** The council called it
  "returning"; the endpoint is `on_the_air`, and the label says what the list actually is.
- **No Browse item in the header.** See §5's crossings: it costs the account name its width at 375.
  The shelf carries both entry points instead.
- **The detail page has no reserved slot for Request.** The text description *is* the reserved
  place; an empty bounded box with nothing in it would read as a broken control. Lane 2 adds the
  action when it can honour it.
- **Capture settles lazy images before a full-page shot.** A full-page screenshot taken from the
  top never scrolls, so `loading="lazy"` posters below the fold photographed as their w92 blur
  placeholder — evidence of the network, not of the layout. Every matrix now flips the attribute
  and awaits `decode()`.
- **Two capture assertions were tightened, not loosened.** "Only the first row loads posters
  eagerly" now counts poster images per row (`4 / 0 / 0`) instead of every `img` in `main`, which
  had counted the blur placeholders too; and the row-fixture assertion counts titles per row rather
  than trusting a total.
- **The first `perception` gate scored 7/10 and named one seam: search never claimed the page.**
  The marketing H1 and the rows' subtitle stayed on screen while the rows were gone, the new state
  was announced below them at 375, and a result set had no labelled way back to the rows. The
  search state now owns the H1 (`Results for “q”`), the page line sits under it, and a results
  state carries `← Browse the lists`. The panels keep their own action, so no screen has two
  controls with one label. Evidence for the error, unconfigured, page-2 and light zero-result
  states was added in the same change — the gate had to score them blind before.
- **A claimed caption-baseline flaw was refuted by measurement, not argument.** The plan said a
  two-line title pushes its own meta line 18px off the row baseline. Measured on the live dev
  view: **0 rows with a baseline break in 33 rows** at 375 and 900 — `min-h-[2lh]` on the title
  plus `mt-auto` on the meta already does it, and the gate's reading was the correct one.
- **The third gate shipped the lane at 8/10.** It named five nits and, deliberately, left them:
  `/browse` has three names across three screens ("Browse all", "Browse the lists", "Browse"); the
  zero state repeats the query in the heading and the panel; the error state offers a retry in the
  form and in the panel; a single-page result set and a search-unconfigured state have no shot;
  and the filled link-CTAs now carry the same `hover:opacity-90` as `Button`'s primary variant.
  None is on the main path. A future pass should fix them together, not one per commit.

### From the two-axis review

The standards and spec passes over `2443e6b..HEAD` found no behavioural defect in the lane, and
fourteen items between them. What changed:

- **`search-results.tsx` exists after all.** §5 named the file and the first build inlined the
  component into `page.tsx` behind a five-way branch without recording it. It is extracted now, so
  the tree matches §5 and the page file is navigation and state, not four result panels.
- **The shelf's empty states got honest.** `EmptyShelfNotice` treated every non-unconfigured state
  as a failure, so a *fresh* shelf with no titles said "The shelf couldn't reach TMDB" — sending an
  admin to check a key that was working. It now has a `fresh` branch. The error panel also gained
  **Browse the catalogue**: the rows and the search travel different URLs, so one dead endpoint is
  not a dead catalogue, and before this the only exits from a shelf failure were Settings and a
  retry of the same call.
- **`MEDIA_TYPES` is a `Record<MediaType, true>`, not a `string[]`.** The list form compiled if
  `MediaType` ever gained a member, and the new value would 404 on a route the type system said
  existed. Keyed by the type, widening it breaks the build in the one place that decides whether a
  URL segment is a media type.
- **`settleImages` moved to `scripts/settle-images.mjs`.** It had been written twice and only the
  capture copy was right: `decode()` on an image whose request has not started rejects, so the live
  copy returned immediately and could photograph the placeholder it was meant to wait for.
- **The capture no longer swallows a failed key save.** A `.catch(() => {})` on the masked-key wait
  meant a save that did not land surfaced forty lines later as "0 posters", which reads like a TMDB
  problem.
- **Three §7 assertions now exist** rather than being implied: a v4 token on a detail read (not just
  search), a failing row degrading to its saved snapshot while siblings render, and the two new log
  lines carrying neither the query nor the key. 150 tests became 153.

Recorded rather than changed:

- **Four copies of the unconfigured panel** (shelf, browse rows, browse search, title). Two are this
  lane's. Sharing them means a component that takes a different action per surface — Settings from
  the shelf, nothing from the title — so the duplication is the cheaper of the two for now.
- **`describeFailure` logs `error.name`**, so a DNS failure and a socket reset both read as
  `TypeError`. Widening it to the message risks putting a request URL in the log, which is the thing
  the seam is careful not to do; left as is deliberately.
- **`getRow` is a fifth export** beyond §5's four, `generateMetadata` is not in §5's file list, and
  the pager offers "Previous" where §2 said "a 'more' link". All three are improvements found while
  building; none is in §11's earlier list because this is that list.
- **§7's "metadata rows share one baseline" on the detail page was never asserted.** The detail
  facts are one wrapping line, not a row of aligned cells, so there is no baseline to hold; §11's
  0-in-33 measurement is about the browse rows, which is the claim that has meaning.