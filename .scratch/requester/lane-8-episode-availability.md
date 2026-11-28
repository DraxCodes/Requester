# Lane 8 — season and episode availability

**Date:** 2026-11-28
**Council:** skipped. Lane 7 settled the seam and the vocabulary; the user chose the three
open questions on 2026-11-28: statuses on episode rows *and* season cards, status only (no
new request path), implement directly without a hillclimb run.
**Fixed point:** `main` at `2e6f78f` (355 tests, typecheck/build green, capture 337/337,
Plex lane deployed to `:3000` and `:3001`).

## 1. Goal

Lane 7 answered "is this series here at all". This lane answers the next question, on the
surface where it is actually asked: **which episodes are here, and what is missing**.

A partly-owned series keeps its title-level `On Plex` tag — the duplicate-request guard
does not change. Inside the season page each row says **On Plex**, **Missing** or
**Upcoming 12 Dec 2026**, and each season card on the title page says **On Plex**,
**3 of 8 on Plex** or **None on Plex**.

## 2. Scope

### In scope

- An episode index in SQLite, filled by the same Plex sync as lane 7.
- Per-episode status on the season page, computed from the index plus TMDB air dates.
- Per-season owned counts on the title page's season cards.
- The admin sync line reports the episode inventory beside the title count.
- Tests and capture evidence for every state.

### Out of scope

- Any new request action. A missing aired episode is a fact, not a button; the series stays
  `ready` and Sonarr's own missing-episode search is the repair path (user decision).
- Jellyfin episodes. The table and function shapes accept a second source; no adapter ships.
- Episode-level tag on the episode page, the shelf or the request list.
- Detecting Plex's per-episode watch state, quality, or versions.
- Shows whose Plex numbering is absolute (anime). See §9.

## 3. Decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | **One episode sweep per show section (`type=4`), not per-show children** | One paginated call per 500 episodes instead of one per season. A 200-show library costs a handful of requests, not hundreds. |
| D2 | **`library_episode` keyed by `(media_server_id, show_tmdb_id, season, episode)`** | TMDB identity, same as the title index; no join to `library_item`, so an episode row cannot be orphaned by a rename. |
| D3 | **Statuses appear only for shows Plex has indexed episodes for** | "Not in Plex" and "synced before this lane" look identical in SQLite. Claiming *Missing* for every episode of an unindexed show would be a lie on first render. |
| D4 | **Owned wins over the air date** | A file Plex has is here, whatever TMDB says about the date. |
| D5 | **`Missing` only for an aired episode** (`airDate <= today`, UTC) | An unaired episode is `Upcoming`, with its date when TMDB has one. No date at all is `Upcoming` without one — the least wrong word, because it does not claim it aired. |
| D6 | **Season cards show owned-vs-listed counts, never missing-vs-upcoming** | The title payload has per-season counts but no air dates; a card cannot prove the split, so it does not claim one. |

## 4. Screen map and copy

### 4.1 Season page

Header, under `6 episodes · 2023`:

- Complete: **All 6 on Plex**
- Partial: **3 of 6 on Plex · 2 missing · 1 upcoming**
- None: **None on Plex · 3 missing · 3 upcoming**
- Zero segments are omitted (`3 of 6 on Plex · 3 missing`).
- No index for the show: the line is absent. Nothing claims an unknown.

Each episode row gains one pill beside the name, in the poster tag's language:

```text
1  Romance Dawn            ● On Plex
   6 Apr 2023 · 24m

2  The Man in the Straw Hat  ● Missing
   6 Apr 2023 · 24m

5  A New Morning            ● Upcoming 12 Dec 2026
   12 Dec 2026 · 24m
```

- `data-episode-status="on-plex" | "missing" | "upcoming"` on the pill, for capture.
- Dot colours: On Plex amber `#e5a00d` (the poster tag), Missing `bg-danger`, Upcoming
  `bg-muted`.
- Text carries the meaning; the dot is decoration.
- The row keeps one link; the pill is inside it.
- With no index the pill renders nothing.

### 4.2 Season cards (title page)

Under `6 episodes · 2023`, a reserved line (`min-h-[1lh]`, so counts stay on one baseline):

- Complete: **On Plex**
- Partial: **3 of 6 on Plex**
- None: **None on Plex**
- No index: empty line, no word.

The line uses `data-season-availability=""` for capture. It is not a second link.

## 5. Data contract

```text
library_episode
  id              text primary key
  media_server_id text not null references media_server(id) on delete cascade
  show_tmdb_id    integer not null
  source_item_id  text not null          -- Plex episode ratingKey
  season_number   integer not null
  episode_number  integer not null
  seen_at         integer timestamp not null
  unique (media_server_id, show_tmdb_id, season_number, episode_number)
  index (show_tmdb_id, season_number)
```

Additive migration `drizzle/0005_*.sql`; `EXPECTED_MIGRATION_COUNT` 5 → 6.

Reads (SQLite only, never a socket):

```ts
episodesForSeason(tmdbId, seasonNumber): { episodeNumber: number; seenAt: Date }[]
episodeCountsBySeason(tmdbId): Map<number, number>   // season -> owned
hasEpisodeIndex(tmdbId): boolean
```

`server/library/index.ts` exposes:

```ts
seasonAvailability(tmdbId, seasonNumber):
  { indexed: boolean; owned: Set<number> }
seasonOwnership(tmdbId): Map<number, number> | null  // null when no index
```

## 6. Sync

`fetchPlexTitles` becomes `fetchPlexLibrary`, returning titles **and** episodes:

1. `/library/sections` as today.
2. For each `movie` section: `type=1`, unchanged.
3. For each `show` section: `type=2`, building `ratingKey -> tmdbId` for the shows that carry
   a TMDB GUID and are not empty shells.
4. For each `show` section: `type=4`; each row's `grandparentRatingKey` resolves through that
   map. Rows whose show is not in the map are skipped — no TMDB id, no row.

Episode parsing: `season_number = parentIndex`, `episode_number = index`, both integers ≥ 0;
a row missing either is skipped. Duplicates (two files for one episode) collapse on the
unique key.

`replaceLibrarySnapshot` writes titles and episodes in the same transaction with the same
monotonic `seen_at`, and deletes both kinds of row older than it. A failed sync still keeps
everything and records only the enum.

`mediaSyncLine` appends `· 1,234 episodes` when the index has any.

## 7. Request path

Unchanged. A series with one indexed episode is `ready`; a series with an indexed episode
missing stays `ready`. Missing episodes are not requestable, by decision D-lane-8 and the
lane-7 guard.

## 8. Tests and capture

Tests:

- `tests/library-episodes.test.ts` — page parsing (fields, unknown show, non-episode rows,
  duplicates), status helper (owned wins, aired, future, no date, unindexed), summary copy.
- `tests/library-store.test.ts` — episode snapshot replace and failure keep; counts.
- `tests/library-sync.test.ts` — both kinds written, stale deleted, outcome carries counts.

Capture (`scripts/plex-stub.mjs`, `scripts/capture.mjs`):

- Stub answers `type=4` for the show section: One Piece S1 has 3 of 6.
- TMDB stub gains a One Piece S1 payload: 4 aired episodes and 2 future.
- Assertions: sync line reports episodes; season page rows show on-plex / missing /
  upcoming; header summary; a season on a show with no index has no pill; season card line
  on the title page; no Plex socket during those renders.
- Screenshots at 375/900, dark/light: the season page with all three states, and a crop of
  the season cards.

## 9. Known limitation

Plex can number a show absolutely (episode 1..1000 across all seasons, `parentIndex` 0 or 1)
while TMDB numbers within a season. Those rows will not line up, and a season page can
claim episodes missing that are present under another number. The title-level tag is
unaffected, and the season line is a claim about the index, not about the files. A future
lane can match on TVDB ids (`Guid[]` carries `tvdb://`) instead of indexes.

## 10. Checks

- `npm test`
- `npm run typecheck`
- `npm run build`
- `node .opencode/tools/base.mjs check .`
- `docker compose config --quiet`
- `CAPTURE_PORT=3110 npm run capture`
- Deploy both containers (`:3000` and `:3001`) per `AGENTS.md`.

## 11. As built

**Date:** 2026-11-28. Implementation committed on `main` above `2e6f78f`.

### Shipped

| Area | Files |
| --- | --- |
| Schema and migration | `src/server/db/schema/library.ts` (`libraryEpisode`), `drizzle/0005_nasty_shinko_yamashiro.sql`, `src/server/db/migrations.ts` (`EXPECTED_MIGRATION_COUNT = 6`) |
| Plex client | `src/server/library/plex.ts`: `readEveryRow`, `fetchPlexLibrary`, `parseEpisodePage`/`parseEpisodeRow`, `parsePlexRow` |
| Index and reads | `src/server/library/store.ts`: snapshot writes/deletes episodes, `hasEpisodeIndex`, `episodesForSeason`, `episodeCountsBySeason`; `src/server/library/index.ts`: `seasonAvailability`, `seasonOwnership`, episode count in `SyncOutcome` and `mediaSyncLine` |
| Vocabulary | `src/lib/library.ts`: `EpisodeAvailability`, `episodeAvailability`, `episodeAvailabilityLabel`, `seasonSummaryLine`, `seasonCardLine` |
| Season page | `src/app/(app)/browse/[mediaType]/[tmdbId]/season/[seasonNumber]/page.tsx`: header line, per-row pill |
| Season cards | `src/app/(app)/browse/[mediaType]/[tmdbId]/page.tsx`, `src/components/title/season-list.tsx` |
| Fixtures and evidence | `scripts/plex-stub.mjs` (`type=4` rows), `scripts/seed.mjs` (One Piece detail + seasons), `scripts/capture.mjs` (One Piece S1 payload, assertions, evidence) |
| Tests | `tests/library-episodes.test.ts` (new), plus episode cases in `library-store`, `library-sync`, `library-plex`, `settings-plex` |

### Deviations from the plan

1. **`replaceLibrarySnapshot` keeps its three-argument shape and takes episodes as an
   optional fourth argument.** Title and episode rows are written in the same transaction
   and stamped with one `seenAt`, but a lane-7 caller (tests, older syncs) needs no change;
   an omitted episode list still deletes the previous episode index.
2. **Two capture markers, not one.** The season header uses `data-season-availability` and
   the season card uses `data-season-card-availability`, because one page contains both and
   a shared selector would read two elements.
3. **An indexed show can have an unindexed season.** `seasonAvailability` returns
   `indexed: true` when this season has rows *or* the show has rows in another season. A
   season Plex scanned and left empty is therefore `Missing`/`Upcoming`, which is a claim
   about the index, not about the files (§9).
4. **Episode reads deduplicate across servers** by episode number, keeping the newest
   `seenAt`. Plex and a future Jellyfin adapter write the same table.
5. **The sync line appends the episode inventory only when non-zero**, so a lane-7
   snapshot still reads `1,234 titles` rather than `1,234 titles · 0 episodes`.
6. **The One Piece fixture carries no season poster**, deliberately exercising the
   typographic `S1` fallback in the same evidence. Its two future episodes are dated 2030
   so the screenshots do not turn into `Missing` as the calendar advances.

### Checks

| Check | Result |
| --- | --- |
| `npm test` | **384 passed / 35 files** (29 new) |
| `npm run typecheck` | clean |
| `npm run build` | succeeded; all routes built |
| `node .opencode/tools/base.mjs check .` | clean, 61 files |
| `docker compose config --quiet` | exit 0 |
| `CAPTURE_PORT=3110 npm run capture` | **347/347 assertions** |
| Deployment | `requester` (:3000) and `requester-dev` (:3001); migration count 6 verified in both |

### Evidence

- `docs/evidence/season-availability-375-{dark,light}.png` (all three states on one page)
- `docs/evidence/season-availability-900-{dark,light}.png`
- `docs/evidence/title-season-availability-375-{dark,light}.png` and
  `-900-{dark,light}.png` (the card's `3 of 6 on Plex` line)
- `docs/evidence/capture.md` lists every image.

### Not run

- The manual live probe against a real Plex server (no URL/token is configured here).
- The perception hillclimb gate; the user chose direct implementation and reviews these
  screenshots instead.

### Security audit

`security-auditor` reviewed the slice at the commit boundary. **Verdict: pass**, with one
LOW finding fixed before the commit.

- **Claim 1 — token handling: confirmed.** Every request funnels through `plexRequest`;
  the token travels only in `X-Plex-Token`, redirects are errors, the 5 s signal covers the
  body read, and section paths are Plex-response-derived and encoded.
- **Claim 2 — all-or-nothing snapshot: confirmed.** The full fetch completes before any
  write; one transaction writes both kinds, deletes stale rows and stamps the run; a failure
  records only the enum and keeps the previous snapshot.
- **Claim 3 — identity and unknown-is-not-absent: confirmed.** The key is `(server, show
  TMDB id, season, episode)`; no title/year matching. A Plex response can mint ownership,
  but only the admin-chosen server (or a MITM on a plain-`http` origin) can, the effect is
  display-only, and no request path, SQL or secret is reachable from it.
- **Claim 4 — input and copy: confirmed.** Route numbers are validated and must name a
  listed season; all reads are parameterized Drizzle; no secret can reach the new copy.
- **Claim 5 — secrets: confirmed.** No real token or credential in fixtures, tests or docs;
  the stub token is `verify-plex-token` and a test asserts the real one never appears in a
  result.

**Fixed:** `readEveryRow` returned `ok: true` when it exhausted `MAX_PAGES_PER_SECTION`, so
a section larger than 100,000 rows would have been stored as a complete snapshot — and the
stale-row delete would then report every unreached episode as **Missing**. It now returns
`failure: "rejected"`, keeping the previous snapshot;
`tests/library-plex.test.ts` drives 200 full pages and asserts the failure and the untouched
index.

**Noted, no action:** an `http://` base URL sends the token in cleartext. That is the
product's explicit LAN decision; use `https://` when Plex is remote.