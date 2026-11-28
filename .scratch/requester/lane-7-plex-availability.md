# Lane 7 — Plex availability on the shelf

**Date:** 2026-11-28
**Council:** skipped. The user settled the shape on 2026-11-28: Plex first, top-left
`On Plex` tag, any episode counts as owned, season/episode checks are a later lane.
**Fixed point:** `main` at `48ce9fd` (309 tests, typecheck/build green, capture 322/322).

## 1. Goal

Make the shelf honest about what is already in the house.

When a film or series is present in Plex, its poster card says **On Plex** before anyone
opens it, and the title page says **Ready to watch** instead of offering to request it. A
title that Plex already has is never posted to Radarr or Sonarr, even when arr says it does
not know the title.

Plex is the first source. Jellyfin is the second adapter behind the same seam, not a second
feature. Episode and season availability — `missing` / `upcoming (date)` — is a later lane.

## 2. Scope

### In scope

- A Plex integration row (address + token) on `/settings/integrations`.
- A full Plex library sync into SQLite, keyed by `(mediaType, tmdbId)`.
- `On Plex` on every poster card: shelf rails, `/browse` rails, and search results.
- `On Plex` on the title poster and **Ready to watch** in the request control.
- A request-path guard that never posts an owned title to arr.
- A `Sync now` control and a past-tense last-sync line.
- The `LibrarySource` seam for Jellyfin, with Plex as the only implementation.

### Out of scope

- Jellyfin implementation. The interface and tables must not need reshaping for it.
- Season/episode availability, `missing`, `upcoming (date)`, or episode counts on the
  season page. The data model leaves a seam; the UI does not ship yet.
- Plex playback, watch state, per-user data, Plex usernames, or Plex libraries other than
  `movie` and `show`.
- Changes to `/requests`. It remains a record of intent, not a library browser.
- A new admin nav item. Plex lives on the existing Integrations page.
- Replacing TMDB as the metadata source. TMDB stays canonical for titles, posters, air
  dates and discovery.

## 3. Decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | **Plex first; Jellyfin behind `LibrarySource`** | The user's server is Plex. Jellyfin is a later adapter, not a second schema. |
| D2 | **A local `library_item` index, not a per-card Plex call** | A page render must not wait on Plex. One batch SQLite read per page; one sync per TTL. |
| D3 | **Top-left `On Plex` pill on the poster** | Reading order; does not collide with poster title art; works at 375. Text, not colour alone. |
| D4 | **Any episode means owned** | A second request would duplicate the series. Completeness is a later, richer answer. |
| D5 | **Owned titles get `ready`, never a fake `request` row** | The request table records intent. Ownership is a separate fact and can disappear from Plex. |
| D6 | **Plex config on `/settings/integrations`; no new nav item** | It is a source of truth for the shelf, like TMDB. The admin nav stays four sections. |
| D7 | **Page renders are SQLite-only; the request guard refreshes** | Reading is cheap and never blocks. A tap may wait for one sync, because a duplicate is worse. |
| D8 | **New migration: `media_server` + `library_item`** | The arr table is shaped for Radarr/Sonarr (`qualityProfileId`, `rootFolder`); Plex is not an arr. |

## 4. Screen map and copy

### 4.1 The poster tag — all poster surfaces

One component, `AvailabilityTag`, used by `PosterCard`. It renders nothing when the title is
not owned.

```text
┌──────────────────┐
│ ● On Plex        │
│                  │
│     poster       │
│                  │
└──────────────────┘
Title
2021 · Film
```

- Position: `absolute left-2 top-2`, inside the existing 2:3 poster box.
- Shape: a small pill, `inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5
  text-[10px] font-medium`, token surface (`bg-background/90`, `text-foreground`,
  `border-border`) with `backdrop-blur-sm` and `shadow-sm`.
- Marker: one 1.5px dot. Plex amber. The dot is decorative; the word carries the meaning.
- Copy: **On Plex**. When Jellyfin exists: **On Jellyfin**. When both: **Available**.
- The pill is inside the card's one link. It is not a second focus stop.
- The card's existing `aria-label` gains `, on Plex` (or `, on Plex and Jellyfin`) so the
  accessible name is complete without reading the visual pill twice.
- No hover change on the pill; the card's border/hover behaviour is unchanged.
- If the title has no poster, the pill still appears over the initial-letter placeholder.
- `data-availability="plex"` on the pill for capture.

`PosterCard` gains an optional `availability` prop:

```ts
type Availability = { sources: LibrarySource[] };
```

`PosterWall`, `PosterRail` and `PosterRails` pass it through. The page computes it once for
all titles it is about to draw.

### 4.2 Title page

- Same `On Plex` pill on the large poster.
- The `RequestControl` renders **Ready to watch** (the existing success chip), never **Ask
  for it**.
- The chip's subline is **On Plex** instead of `Checked X ago`. If both sources exist later:
  **On Plex and Jellyfin**.
- If arr is not configured but Plex owns the title, the page still says **Ready to watch**;
  it does not say "Requests aren't set up yet."
- If the Plex index is stale, the tag still shows. The source line is a memory of the last
  sync, not a live claim. The admin page owns the freshness sentence.
- No second button, no modal, no toast.

### 4.3 Integrations — `/settings/integrations`

A **Plex** block on the existing page. Heading first, then a short sentence:

> Plex tells the shelf what you already have. The token is encrypted before it is stored;
> only the last four characters are shown back.

Fields:

- **Address** — `http://192.168.1.20:32400`, normalised like an arr URL. LAN HTTP is
  allowed; embedded credentials, query strings and fragments are rejected.
- **Token** — masked after save. Blank on edit means "keep the stored token". A help line
  under the field says where it comes from: Plex Web → any title → ⋯ → Get Info → View XML;
  the token is the `X-Plex-Token` value in the new tab's address. Link to Plex's support
  article, not a copied token.
- **Save** — stores the row and clears the old test stamp.
- **Test** — `GET /library/sections`, read-only. Writes the existing past-tense check stamp
  pattern: `Last check passed · 2 minutes ago`, `Last check failed · 1 hour ago`, `Not
  tested yet`. Never "Connected".
- **Sync now** — runs the full snapshot. Disabled while running.
- **Status line** — `Last synced 2 minutes ago · 1,234 titles`, `Not synced yet`, or
  `Couldn't reach Plex. Showing the last synced library.` The failure sentence names no
  body, URL or token.

No update control here. No new nav item. The Overview health strip remains TMDB/arr-focused
in this lane; Plex freshness lives where the Plex controls are.

## 5. Data contract

New module `src/server/library/` with four files:

- `types.ts` — `LibrarySource`, `OwnedTitle`, `LibraryFailure`.
- `store.ts` — Drizzle reads/writes; no sockets.
- `plex.ts` — the Plex client and parser; no DB.
- `index.ts` — sync orchestration and the ownership API the app calls.

The rest of the app imports only `src/server/library`, never `plex.ts` or Drizzle.

```ts
export type LibrarySource = "plex" | "jellyfin";

export type OwnedTitle = {
  sources: LibrarySource[];
  /** The successful sync that last saw this title. */
  lastSeenAt: Date;
  /** Plex `leafCount` for a show; null for a film or when Plex omitted it. */
  episodeCount: number | null;
};

/** One batch query for a page of cards. Key is `${mediaType}:${tmdbId}`. */
export function ownedForTitles(
  titles: Array<{ mediaType: MediaType; tmdbId: number }>,
): Map<string, OwnedTitle>;

/** One title, for the title page and the request guard. */
export function ownedTitle(mediaType: MediaType, tmdbId: number): OwnedTitle | null;
```

### 5.1 Tables

```text
media_server
  id            text primary key
  kind          text not null, enum ("plex", "jellyfin")
  label         text not null
  base_url      text not null
  secret_enc    text not null
  last_synced_at integer timestamp nullable
  last_sync_error text nullable          -- enum id, never a body
  created_at    integer timestamp not null
  updated_at    integer timestamp not null
  unique (kind)

library_item
  id              text primary key
  media_server_id text not null references media_server(id) on delete cascade
  source_item_id  text not null          -- Plex ratingKey
  media_type      text not null, enum ("movie", "tv")
  tmdb_id         integer not null
  title           text not null
  year            integer nullable
  episode_count   integer nullable       -- Plex leafCount for shows
  seen_at         integer timestamp not null
  unique (media_server_id, media_type, tmdb_id)
  index (media_type, tmdb_id)
```

- `source_item_id` is kept for the future season/episode lane; it is not used by the tag.
- `episode_count` is kept for the future partial-series note; it is not used by the tag.
- The unique key is per source. A title on both Plex and Jellyfin later has two rows and
  `ownedForTitles` merges them into one `sources` array.
- Deleting a `media_server` cascades its items. Removing Plex removes its tags immediately.

### 5.2 Migration

New `drizzle/0004_*.sql`, `EXPECTED_MIGRATION_COUNT` changes from 4 to 5. No existing table
changes. The migration is additive.

## 6. Plex sync

### 6.1 The client

`src/server/library/plex.ts` follows the arr client's house rules:

- The origin comes from the stored `media_server` row, never from a caller.
- Fixed paths; `X-Plex-Token` header only, never a query parameter.
- `Accept: application/json`; Plex returns XML by default.
- `redirect: "error"`; 5-second `AbortSignal.timeout`; `cache: "no-store"`.
- Errors are enum ids: `unreachable`, `refused`, `rejected`, `notfound`, `unconfigured`.
  No response body, URL or token is logged or rendered.
- The token is read with `readMediaServerSecret` and never leaves the server.

### 6.2 The calls

```http
GET /library/sections
X-Plex-Token: <token>
Accept: application/json
```

Keep sections whose `type` is `movie` or `show`; skip `artist`, `photo`, and everything
else. A missing library is `notfound`, not an empty success.

For each section:

```http
GET /library/sections/{sectionId}/all?includeGuids=1&type=1&X-Plex-Container-Start=0&X-Plex-Container-Size=500
X-Plex-Token: <token>
Accept: application/json
```

`type=1` is movies, `type=2` is shows. Paginate until a page is empty or the returned
`X-Plex-Container-Total-Size` is reached. Cap at 200 pages per section so a broken server
cannot loop forever.

Each `MediaContainer.Metadata[]` item:

- Read `Guid[]`; find an entry whose `id` starts with `tmdb://`; parse the integer.
- Skip items with no TMDB GUID. Never fall back to title/year matching.
- `movie`: an item in the library counts as owned.
- `show`: require `leafCount > 0` when the field is present; a show with no episodes is not
  owned. If `leafCount` is absent, count the show, because Plex omitted the count.
- Deduplicate by `(mediaType, tmdbId)`. Multiple versions of one film are one owned title.

### 6.3 The snapshot

`syncPlex()`:

1. Reads the Plex row and secret; no row means `unconfigured`.
2. Fetches sections, then every movie/show page.
3. In one transaction, upserts each `(media_server_id, mediaType, tmdbId)` with `seen_at =
   syncStartedAt`.
4. Deletes rows for that server whose `seen_at` is older than `syncStartedAt`.
5. On success writes `last_synced_at = now`, `last_sync_error = null`.
6. On failure writes only `last_sync_error`; the previous rows and `last_synced_at` stay.
   A failed sync never empties the tag set.

`SYNC_TTL_MS = 15 * 60 * 1000`.

### 6.4 Freshness

- Page renders call `ownedForTitles` / `ownedTitle`, which are SQLite-only. They never wait
  on Plex.
- `createRequest` calls `ensurePlexFresh()` before the arr lookup. If Plex is configured and
  `last_synced_at` is older than the TTL, it awaits one `syncPlex()`. If the sync fails, it
  keeps the last index and continues to arr; Plex being down must not make requests
  impossible.
- `Sync now` calls `syncPlex()` directly. `Test` only reads `/library/sections`.
- The first save does not auto-sync; the admin can press **Sync now**, and the first request
  after the TTL will sync.

## 7. Request path

### 7.1 Reading a title

`getRequestState(mediaType, tmdbId)` checks the library index first:

- Owned: `{ status: "ready", checkedAt: lastSeenAt, stale: false, failure: null, blocked:
  null, sources }`.
- Not owned: existing `request` row and `setupBlock` behaviour.

`RequestState` and `RequestStateView` gain:

```ts
sources: LibrarySource[];
```

`toView` serialises it. The client `RequestControl` uses it only to print **On Plex**; it
does not need to know how the index was built.

### 7.2 Asking for a title

`createRequest` order:

1. `ensurePlexFresh()` if Plex is configured and stale.
2. If `ownedTitle` says owned, return the external `ready` state. No arr call, no
   `recordRequest`.
3. Otherwise run the existing setup block, `lookupTitle`, `inLibrary` adoption, `addTitle`
   path unchanged.

A title that is in arr but not Plex keeps today's behaviour. A title in Plex but not arr is
ready. A title in neither is requested normally.

If Plex is unreadable or unreachable, `ensurePlexFresh` logs one enum line and returns the
last index. It never blocks the request on Plex.

### 7.3 Partial series

- Any series with at least one episode is owned.
- The poster tag is still **On Plex**.
- No season or episode status is computed in this lane. The title page's season list is
  unchanged.
- The future lane reads `library_item.source_item_id`, adds `library_episode`, and compares
  Plex episodes to TMDB `SeasonDetail.episodes` by season/episode number and air date.

## 8. Security

- The Plex token is account-wide, not library-scoped. Encrypt at rest with the existing
  `encryptSecret`; never return it to a browser; show only `maskSecret`.
- Send it in `X-Plex-Token`; never in a URL or a log.
- The admin-entered address may point at a LAN host. Reject non-HTTP schemes, embedded
  credentials, query strings and fragments. Do not follow redirects.
- Fixed paths only. No caller-supplied path, no caller-supplied headers.
- Timeouts on every request; a sync caps pages.
- No per-user data, no Plex usernames, no watch history, no IP addresses.
- The Plex form and sync action are admin-only, like the existing integrations page.
- Capture and tests use a stub; no real token in the repo.

## 9. Evidence

### Unit tests

- `tests/library-plex.test.ts`: section parsing, `movie`/`show` filtering, GUID extraction,
  no-TMDB skip, pagination, page cap, failure enums, no token in error text.
- `tests/library-store.test.ts`: upsert, unique key, snapshot delete, cascade on server
  delete, `ownedForTitles` batch merge.
- `tests/library-sync.test.ts`: success writes `last_synced_at`; failure keeps rows and
  writes only `last_sync_error`; TTL gate.
- `tests/request-owned.test.ts`: owned title returns `ready` with no arr call and no new
  row; unowned title keeps the existing path; Plex failure falls through to arr.
- `tests/settings-plex.test.ts`: URL/token validation, masking, test stamp, save clears the
  stamp.

### Capture

Add a `scripts/plex-stub.mjs` with two sections and a small library:

- one owned film, one owned series with `leafCount > 0`;
- one unowned film, one unowned series;
- one item with no TMDB GUID (must not tag).

The capture asserts:

- `/` and `/browse` show `On Plex` on the owned cards and not on the others.
- A search result for an owned title shows the tag.
- The owned title page shows `On Plex` and `Ready to watch`, with no `Ask for it`.
- `POST /api/request` for an owned title returns `ready`; the arr stub records no POST.
- `/settings/integrations` shows the Plex block, `Sync now`, and `Last synced ...`.
- At 375 and 900, light and dark, the pill does not overlap the poster title art, does not
  overflow, and remains readable. Screenshots in `docs/evidence/`.

### Checks

- `npm test`
- `npm run typecheck`
- `npm run build`
- `node .opencode/tools/base.mjs check .`
- `docker compose config --quiet`
- `npm run capture` on `CAPTURE_PORT=3110`.

### Live probe

Manual, against the user's Plex:

1. Save the Plex address and token on `/settings/integrations`.
2. Press **Test**; expect a past-tense check line.
3. Press **Sync now**; expect a title count and a `Last synced` line.
4. Open a known-owned title; expect `On Plex` and `Ready to watch`.
5. Remove it from Plex, sync again; expect the tag to disappear.

No token, address or personal hostname is committed.

## 10. Future lane — season and episode availability

Not built here. The intended shape:

- `library_episode` keyed by `(media_server_id, show_tmdb_id, season_number,
  episode_number)`, with `source_item_id` and `seen_at`.
- Plex: `GET /library/metadata/{showRatingKey}/children` for seasons, then each season's
  children for episodes. Use `parentIndex` / `index` for season/episode numbers.
- Jellyfin: `GET /Items?ParentId=...&IncludeItemTypes=Episode&Fields=ProviderIds`.
- Compare against TMDB `SeasonDetail.episodes`:
  - present and aired: **On Plex**;
  - absent and aired: **Missing**;
  - absent and not aired: **Upcoming (date)**.
- The poster tag stays title-level. Season rows and episode rows carry the granular status.
- A series with any episode keeps the poster tag; the season page explains what is missing.

## 11. As built

**Built on 2026-11-28**, on top of `main` at `48ce9fd`. Uncommitted at the time of
writing; see the commit that follows this lane.

### 11.1 What shipped

| Piece | Where |
| --- | --- |
| `media_server` + `library_item`, additive | `src/server/db/schema/library.ts`, `drizzle/0004_volatile_nico_minoru.sql`; `EXPECTED_MIGRATION_COUNT` 4 → 5 |
| URL normalisation, testable without a socket | `src/server/library/url.ts` |
| Plex client and parser | `src/server/library/plex.ts` |
| Drizzle reads/writes, snapshot replacement, check stamps | `src/server/library/store.ts` |
| Sync orchestration, `ensurePlexFresh`, `availabilityForTitles`, admin copy | `src/server/library/index.ts` |
| Client-safe vocabulary (`LibrarySource`, `availabilityKey`, labels) | `src/lib/library.ts` |
| Poster pill | `src/components/poster/availability-tag.tsx` |
| Card wiring and accessible name | `src/components/poster/poster-card.tsx`, `poster-wall.tsx`, `poster-rail.tsx`, `poster-rails.tsx` |
| Page-level batch maps | `src/app/(app)/page.tsx`, `browse/page.tsx`, `browse/search-results.tsx`, `browse/[mediaType]/[tmdbId]/page.tsx` |
| Ownership overlay and request guard | `src/server/requests/index.ts` |
| Chip source line | `src/components/request/request-chip.tsx`, `request-control.tsx`, `src/lib/request-copy.ts` |
| Plex admin block, three intents | `src/app/(app)/settings/settings-form.tsx`, `settings/actions.ts`, `settings/integrations/page.tsx` |
| Capture stub and assertions | `scripts/plex-stub.mjs`, `scripts/capture.mjs` |
| Tests | `tests/library-plex.test.ts`, `library-store.test.ts`, `library-sync.test.ts`, `request-owned.test.ts`, `settings-plex.test.ts` |

`LibrarySource` is defined once, in `src/lib/library.ts`, and re-exported by
`src/server/library`. The spec put it in `types.ts`; keeping it in `lib` is what lets
`PosterCard` name a source without pulling `getDb` into the browser bundle. There is still
one spelling of `plex`.

`plex.ts` has no `kind` column to work with, so `library_item` never stores one either:
ownership queries join `media_server` and merge each row's `kind` into `sources`. The
second source therefore needs no schema change.

### 11.2 Deviations from the draft

1. **A fifth file, `url.ts`.** The address rules (LAN HTTP allowed, credentials/query/
   fragment rejected) are pure functions; separating them keeps `plex.ts` about sockets
   and lets the rules be tested without one.
2. **Pagination counts rows, not a header.** Plex returns `MediaContainer.totalSize` in
   the JSON body; there is no `X-Plex-Container-Total-Size` response header to read. The
   client stops on a short/empty page, or when `totalSize` is reached, and caps at 200
   pages. The request still sends `X-Plex-Container-Start` and `-Size`.
3. **Snapshot stamps are forced forward.** `seen_at` stores whole seconds, so a sync that
   lands in the same second as the previous one would leave the new rows indistinguishable
   from the old. `replaceLibrarySnapshot` forces the new stamp to at least
   `previous.lastSyncedAt + 1000ms`.
4. **The settings copy says "encrypted" once.** The page's intro already promises that keys
   are encrypted before storage; the Plex block repeats only what is specific to it
   ("Only the last four characters of the token are shown back"). The capture asserts the
   promise appears exactly once on the page.
5. **Capture placement and fixtures.**
   - The search-tag assertion lives in the search section of `capture.mjs`, after the TMDB
     key is saved, because search needs a key. The Plex block runs earlier, where the verify
     database still has no TMDB key — the lane-1 "unconfigured" evidence depends on that.
   - The stub owns **Joker** (film), **One Piece** (series, `leafCount: 1000`) and a local
     item with no TMDB GUID that must never be tagged. The draft asked for two owned
     series; one is enough to prove the `leafCount` rule, and it keeps the sync count at 2.
   - Joker's seed fixture gained an overview, runtime, genres and cast so the owned title
     page is a real cached page rather than a card-only row with the "Showing what we saved
     earlier" warning under the pill. The cast has no `profilePath`, so the initials
     fallback is what the evidence shows; fake photo paths would 404 through the image
     proxy and fail the console check.
   - The capture also takes a card-level crop (`poster-on-plex-375-{dark,light}.png`) so
     the pill's placement can be looked at directly, not only asserted.

### 11.3 Checks (real output, 2026-11-28)

| Check | Result |
| --- | --- |
| `npm test` | 34 files, **355 tests passed** |
| `npm run typecheck` | clean |
| `npm run build` | succeeded; 20 app routes, all expected |
| `node .opencode/tools/base.mjs check .` | clean, 61 files |
| `docker compose config --quiet` | exit 0 |
| `CAPTURE_PORT=3110 npm run capture` | **337/337 assertions passed** |

New assertions in the capture:

- The shelf tags the film Plex owns (`/browse/movie/475557`) and leaves `634649` alone.
- The pill stays inside the poster box.
- A shelf render opens no Plex socket (call count unchanged).
- The owned title page shows `On Plex` + `Ready to watch`, offers no `Ask for it`, and is
  not a stale-cache page.
- `POST /api/request` for the owned title answers `200 ready` with `sources: ["plex"]`, and
  the Radarr stub records no `POST`.
- A search result for an owned series carries the tag, its unowned neighbour does not, and
  the render opens no Plex socket.
- The settings block reports `Last check passed · just now`, `Last synced … · 2 titles`,
  and offers `Test` and `Sync now`.

### 11.4 Security audit

The always-on lens ran over the lane's diff (library module, schema/migration, request seam,
settings action, poster components, stub and tests), with the claims stated for it to
confirm or refute. **Verdict: pass.** Tests at audit time: 5 files, 46/46.

Confirmed: the token exists only in the `X-Plex-Token` header and the masked `••••` + last
four; credentials, query strings, fragments and non-http(s) schemes are rejected and
redirects refused, so the stored address cannot pivot; `isAdmin()` gates all three settings
intents; ownership short-circuits `createRequest` before any arr call (and the API route
401s before that); a failed sync can only record an enum and never removes rows; the
migration is `CREATE TABLE`/`CREATE INDEX` only.

Two low notes, both accepted without a code change:

- A base URL's path is preserved, so `http://host:32400/<path>` is fetched as
  `/<path>/library/sections`. Admin-only and same-host; a path prefix is also what a
  reverse proxy under a subpath needs.
- Any signed-in user's tap can trigger one sync per TTL (bounded at 200 pages × 5s per
  section). This is the deliberate cost of D7: a duplicate request is worse than one wait.

### 11.5 Not run

- **The live Plex probe.** No address or token has been entered into the form on this
  machine, and no real credential is committed. The four steps in §9 remain the manual
  acceptance test.
- **Docker Compose Watch.** Not attached for this lane, so the dev container on `:3001`
  was not used; the capture ran against the built app on `:3110`.

### 11.6 Evidence

- `docs/evidence/shelf-375-{dark,light}.png`, `shelf-900-{dark,light}.png` — the shelf.
- `docs/evidence/poster-on-plex-375-{dark,light}.png` — the pill on the poster, cropped.
- `docs/evidence/title-owned-375-{dark,light}.png`, `title-owned-900-{dark,light}.png` —
  owned title page: `On Plex`, `Ready to watch`, the `On Plex` source line.
- `docs/evidence/settings-integrations-*.png` — the Plex block with `Test`, `Sync now` and
  the past-tense lines.
- `docs/evidence/capture.md` — the run's own index of assertions.