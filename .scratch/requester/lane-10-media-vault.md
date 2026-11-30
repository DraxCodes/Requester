# Lane 10 — media vault

**Date:** 2026-11-30
**Council:** skipped by user decision. The user settled the shape in conversation on
2026-11-30: Plex playback history stored as aggregate plays, Sonarr as the airing truth, all
six sections in the first cut, and a fifth admin tab named **Vault**.
**Fixed point:** `main` at `97c6e89`.

## 1. Goal

Give the admin one page that answers "what is in the house, and what is happening to it?"
without opening Plex or Sonarr.

The page is an inventory and a pulse, not a media browser:

- how many films, series and episodes the matched library holds;
- which genres those titles belong to;
- what is still airing and what airs next;
- what has been played most in the last seven days;
- which Plex series Sonarr is not managing;
- what arrived most recently.

Every number is read from SQLite. A page render never waits on Plex or Sonarr; only the
explicit **Refresh** action opens a socket, and a failed refresh keeps the previous
snapshot.

## 2. Scope

### In scope

- A fifth admin section: `/settings/vault`, nav label **Vault**.
- Six sections: at a glance, genres, on air, popular this week, in Plex but not in Sonarr,
  recently added.
- Plex title-sweep enrichment: `Genre[]` tags and `addedAt`.
- A Plex playback-history sweep, stored as aggregate play events.
- A Sonarr snapshot: series status/next airing plus a 14-day calendar window.
- Additive migration: `library_item.added_at`, `library_genre`, `library_play`,
  `arr_series`, `arr_episode`; `integration.library_synced_at` / `library_error`.
- A **Refresh** action that runs both syncs and reports what happened.
- Honest empty, unconfigured and failed states for every section.
- Unit tests, capture assertions, screenshots and notes.

### Out of scope

- Jellyfin implementation. The tables are server-agnostic; a later adapter fills the same
  rows. `library_play` and `library_genre` key by `media_server_id`.
- Per-user, per-device or per-account playback data. History events store the play time and
  the title only.
- A library-filtered browse page ("show me the 42 sci-fi films I own"). Genre rows are not
  links in this lane.
- Radarr comparison for films. The same seam can grow it; the user asked for Sonarr.
- Storage size, resolution or bitrate breakdowns. Plex omits `Part.size` often enough that
  a headline total would be a claim the data cannot keep.
- Automatic vault refresh on page load. The existing 15-minute request-path sync keeps the
  title index fresh; the Playback/airing snapshots refresh when the admin asks or when the
  existing Plex sync runs.
- A chart library. Bars are server-rendered spans, like `WeeklyChart`'s SVG.

## 3. Decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | **Vault is a fifth section under `/settings`** | The `(app)` layout already guards the subtree and the header link already matches `/settings/*`. A new top-level route would buy a second shell and a redirect. |
| D2 | **Page renders are SQLite-only** | Lane 7's rule. A stats page that blocks on a Plex outage is worse than stale numbers. |
| D3 | **Genres come from Plex's own tags** | The title sweep already returns `Genre[]`. TMDB's cache only holds browsed titles, so a TMDB-derived breakdown would silently undercount the library. Genre names are shown as Plex spells them. |
| D4 | **Popularity is aggregate play events, not `viewCount`** | Plex's `viewCount`/`lastViewedAt` on a title is the token owner's watch state, not the household's. `/status/sessions/history/all` gives household events. |
| D5 | **Store `historyKey` and `viewedAt` only; no account or device** | The page is admin-only, but a play count does not need a person. No `accountID`, `deviceID`, username or IP is written. Events older than 30 days are pruned. |
| D6 | **Sonarr is the airing truth** | `/series` carries `status` and `nextAiring`; `/calendar` carries the episode rows. It is one snapshot and it matches "tracked". Plex-only shows get no airing claim rather than a guessed one. |
| D7 | **A history failure does not fail the library sync** | Titles, genres and episodes are the vault's inventory; popularity is a second fact. The last play snapshot stays and the cause is recorded separately. |
| D8 | **A Sonarr failure does not empty its snapshot** | Same rule as Plex: the previous snapshot remains and only the error stamp changes. |
| D9 | **`library_item.added_at` is Plex's `addedAt`** | It is the only "when did this arrive" timestamp the server reports. `seen_at` is the sync run and must not be reused for it. |
| D10 | **Bars are text-first** | Each genre and play row carries the sentence; the bar is a decorative width. No hover-only values, no client bundle. |

## 4. Page map and copy

`/settings/vault`, H1 **Media vault**.

Intro: "What is on the shelves, from the last Plex sync. Counts are titles Plex matched to
TMDB; unmatched files are not counted."

Section order and copy:

### 4.1 At a glance

Four stats in one bordered row, two columns at 375 and four at `sm`:

- **Films** — `library_item` where `media_type = 'movie'`.
- **Series** — `library_item` where `media_type = 'tv'`.
- **Episodes** — `library_episode` rows.
- **Plays this week** — `library_play` rows with `viewed_at` in the last seven days.

### 4.2 Genres

Heading **Genres**, sentence "A title can be in more than one genre."

Top eight by title count, each row:

```text
Drama                  [==============        ]  2 films · 3 series
```

The bar's width is the row's total over the maximum. A zero half is omitted. Empty state:
"Plex didn't return genre tags for this library. Sync again after Plex finishes matching
titles."

### 4.3 On air

Heading **On air**, sentence "From Sonarr's tracked series."

- A line: **12 series still airing** (status `continuing`).
- **Next episodes** — up to six rows in the next 14 days: `One Piece · S1E4 The Pirate King ·
  Mon 8 Dec`.
- Empty: "Nothing scheduled in the next two weeks."
- Sonarr unconfigured: "Sonarr isn't configured, so airing status is unknown." with a link
  to Integrations.
- Sonarr configured but never synced: "Sonarr hasn't been checked yet. Refresh to read it."

### 4.4 Popular this week

Heading **Popular this week**, sentence "Plex playback events in the last seven days. No
account or device is stored."

Top eight by play count, each a bar row: `Joker · Film — 3 plays`.

- Empty: "No playback recorded this week."
- History failed: "Plex couldn't be read for playback history. Showing the last snapshot
  from {relative time}." If never read, "Plex hasn't answered for playback history yet."

### 4.5 In Plex, not in Sonarr

Heading **In Plex, not in Sonarr**, sentence "Series the library has that Sonarr isn't
tracking."

- A count, then up to eight series, each linked to `/browse/tv/{tmdbId}`.
- All tracked: "Every series in Plex is tracked in Sonarr."
- Sonarr unconfigured: "Configure Sonarr to compare the two." with a link.

### 4.6 Recently added

Heading **Recently added**, the newest six titles by Plex `addedAt`: `Joker · Film ·
2 days ago`, linked to the title page. Empty: "Plex didn't report when these titles were
added."

### 4.7 Footer

A rule, then: "Titles are what Plex matched to TMDB. Genres and play counts come from Plex;
airing status comes from Sonarr." A **Refresh** control and the last-sync lines.

Refresh is a server action. It runs `syncPlex()` and, when Sonarr is configured,
`syncSonarrLibrary()`, then revalidates the route. The message names what succeeded and
what did not, never a URL, body or key.

## 5. Data contract

### 5.1 `library_item` (lane 7, additive)

```text
added_at  integer timestamp nullable   -- Plex addedAt; null when Plex omitted it
```

`LibraryTitle` gains `genres?: string[]` and `addedAt?: Date | null`. Optional because a
fixture or an old caller may not know them; the store writes `[]` / `null`.

### 5.2 `library_genre`

```text
id              text primary key
media_server_id text not null references media_server(id) on delete cascade
media_type      text not null enum ('movie','tv')
tmdb_id         integer not null
genre           text not null
seen_at         integer timestamp not null
unique (media_server_id, media_type, tmdb_id, genre)
index  (genre, media_type)
```

A snapshot row, like `library_item`: the sync upserts with its `seen_at` and deletes rows
older than that stamp. A title that loses a genre loses the row.

### 5.3 `library_play`

```text
id              text primary key
media_server_id text not null references media_server(id) on delete cascade
source_key      text not null          -- Plex historyKey, normalised to its number
media_type      text not null enum ('movie','tv')
tmdb_id         integer not null
viewed_at       integer timestamp not null
seen_at         integer timestamp not null
unique (media_server_id, source_key)
index  (viewed_at)
index  (media_server_id, media_type, tmdb_id)
```

No account, device, user or IP column. A sweep upserts by `source_key` and deletes events
older than 30 days.

### 5.4 `arr_series` and `arr_episode`

```text
arr_series
  id             text primary key
  integration_id text not null references integration(id) on delete cascade
  tvdb_id        integer not null
  tmdb_id        integer nullable
  title          text not null
  status         text nullable          -- continuing | ended | upcoming | deleted
  year           integer nullable
  network        text nullable
  next_airing    integer timestamp nullable
  seen_at        integer timestamp not null
  unique (integration_id, tvdb_id)
  index  (tmdb_id)

arr_episode
  id             text primary key
  integration_id text not null references integration(id) on delete cascade
  series_tvdb_id integer not null
  series_tmdb_id integer nullable
  series_title   text not null
  season_number  integer not null
  episode_number integer not null
  title          text nullable
  air_date       integer timestamp not null
  seen_at        integer timestamp not null
  unique (integration_id, series_tvdb_id, season_number, episode_number)
  index  (air_date)
```

### 5.5 `integration` (lane 2, additive)

```text
library_synced_at integer timestamp nullable
library_error     text nullable       -- an enum id, never a body
```

## 6. Plex changes

### 6.1 Title parsing

`parsePlexRow` reads:

- `Genre[]` as objects with a `tag` string (or plain strings), trimmed, deduplicated,
  empty names dropped.
- `addedAt` as Unix seconds. A missing or non-finite value is `null`, never zero.

### 6.2 History sweep

After a successful title sweep, the client calls:

```http
GET /status/sessions/history/all?sort=viewedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=500
```

Pages stop on an empty page, on `totalSize`, when a row predates the 30-day cutoff, or at a
40-page cap. No `viewedAt>=` filter: Plex ignores URL-encoded comparison operators, and
fetching newest-first then stopping is the reliable form.

Each row:

- `historyKey` is normalised to its last path segment; a row without one is skipped.
- `viewedAt` is Unix seconds; a row outside the 30-day window is dropped.
- `type: "movie"` resolves `ratingKey` through the movie sweep's `ratingKey → tmdbId` map.
- `type: "episode"` resolves `grandparentRatingKey` (falling back to `grandparentKey`,
  stripping `/library/metadata/`) through the show sweep's map.
- An unresolvable row is skipped, never guessed by title.
- `accountID` and `deviceID` are present in Plex's body and deliberately never read.

A history failure returns `{ ok: false, failure }` from `fetchPlexLibrary`'s `history`
member. It does not abort the title snapshot.

### 6.3 Sync outcome

`syncPlex` returns the existing inventory fields plus `plays` and `history`:

```ts
| { ok: true; titles: number; episodes: number; plays: number;
    history: { ok: true } | { ok: false; failure: LibraryFailure }; seenAt: Date }
```

On a title-sweep failure the outcome is unchanged: old rows, old stamp, only
`last_sync_error`. On a history failure the title stamp and rows are written, and
`history_error` is recorded on `media_server`.

## 7. Sonarr changes

`src/server/arr/sonarr.ts` gains:

- `fetchSonarrLibrary(deps)` → `{ series, episodes }` from `/api/v3/series` and
  `/api/v3/calendar?start=YYYY-MM-DD&end=YYYY-MM-DD&includeSeries=true`.
- `syncSonarrLibrary(deps)` → replaces the snapshot in one transaction, stamps
  `library_synced_at`, clears `library_error`.
- A failure records only the enum and keeps the previous rows.

Parsing rules:

- A series without `tvdbId` is skipped; `tmdbId` is kept when positive.
- `status` is kept only when it is one of the four Sonarr values.
- `nextAiring` is parsed as a date; invalid dates are null.
- A calendar row without a season/episode number or an air date is skipped.
- Calendar rows outside the requested window are dropped by the parser as well as the
  query.
- The snapshot is bounded to the next 14 days.

## 8. Privacy

The lane deliberately adds playback history, which lane 7 excluded. The position:

- Only the play time and the title are stored.
- No account, device, username, IP or per-person count is stored or rendered.
- The page is admin-only, like every `/settings` route.
- Events older than 30 days are deleted on every sweep.
- The copy states that counts are plays, not people.

## 9. Evidence

### Unit tests

- `library-plex.test.ts`: genre/addedAt parsing; history movie and episode resolution;
  missing historyKey, unknown ratingKey and pre-cutoff rows skipped; pagination stop; the
  token is still the only header; accountID/deviceID never reach the result.
- `library-store.test.ts`: genre snapshot replace; play upsert/dedupe/prune; counts.
- `library-sync.test.ts`: history failure keeps titles and records `history_error`; history
  success writes plays.
- `sonarr-library.test.ts`: series/calendar parsing, snapshot replace, failure keeps rows.
- `admin-vault.test.ts`: genre top list, popular top list, not-in-Sonarr comparison,
  recently added, honest empty states.

### Capture

Extend `scripts/plex-stub.mjs`:

- Joker (film, Drama/Crime/Thriller, `addedAt`), One Piece (series), Breaking Bad
  (series, untracked, Drama/Crime/Thriller).
- One Piece episodes stay three.
- History: 3 Joker plays, 2 One Piece plays, 4 Breaking Bad plays inside 7 days; one Joker
  play 40 days old that must be pruned.

Extend `scripts/arr-stub.mjs`:

- A Sonarr library with One Piece (continuing, next airing) and one calendar episode.
- One series not in Plex is not needed; the comparison is driven by the Plex side.

Capture assertions:

- Before configuration, `/settings/vault` shows the unconfigured state.
- After configuration and **Refresh**, the page shows `1 film`, `2 series`, `3 episodes`,
  `9 plays this week`.
- Genre rows include `Drama` with 2 titles; the bar has a width.
- On air shows 1 still airing and the next episode with `S1E4`.
- Popular lists Breaking Bad first with 4 plays.
- In Plex, not in Sonarr lists Breaking Bad and links to `/browse/tv/1396`.
- Recently added lists three titles.
- The page render opens no Plex or Sonarr socket; only Refresh does.
- At 375 and 900, light and dark, the five-tab nav does not overflow and the bars remain
  readable.

### Checks

- `npm test`
- `npm run typecheck`
- `npm run build`
- `node .opencode/tools/base.mjs check .`
- `docker compose config --quiet`
- `npm run capture` on a free port.

### Gate and audit

- `perception` hillclimb gate on the built page; target 8.
- Security audit of the diff, with the claims: no account/device/IP stored; history and
  calendar are bounded; every page render is SQLite-only; the refresh action re-checks
  admin; no secret in a log or a sentence.

## 10. Not run / open

- The live Plex and Sonarr probes. No real address or token is committed; the capture stub
  is the executable contract.
- Jellyfin. The tables can hold it; no adapter ships.
- Radarr's "films not tracked" counterpart.