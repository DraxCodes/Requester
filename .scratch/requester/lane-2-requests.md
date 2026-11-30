# Lane 2 — Requests & integrations

**Type:** lane spec (the second unit after the foundation spec; lane 1 shipped at 8/10)
**Status:** decided, 2026-11-18 — the council's §8 decision is recorded in §10; §11 is filled in during the build
**Parent:** [spec.md](./spec.md) §11 · **Council lane:** 2 of 4, [lane-2-requests-council.md](./lane-2-requests-council.md) §7–§8
**Fixed point:** `b5539cf` (`main`, lane 1 shipped, tree clean but two untracked scratch docs)
**Rubric:** `perception` on the title page's chip and `/requests` (the seam's default), **target 8**
**Floor:** `npm test`, `npm run build` — green after every commit
**Write scope:** `src/server/arr/**`, `src/server/requests/**`, `src/server/db/schema/requests.ts`,
`src/app/api/request/**`, `src/app/(app)/requests/**`, `src/components/request/**`,
`src/components/app-nav.tsx` (the menu only), the title page (one element), `src/server/metadata/**`
(`external_ids` only), `src/lib/request-copy.ts`, `tests/requests.test.ts`,
`scripts/{seed,capture,arr-stub}.mjs`, `docs/evidence/**`

**Constraints that cannot move:** no new dependency; no background job and no scheduler; one
container; SQLite; `src/server/settings/**` is untouched (lane 3's); credentials stay encrypted and
server-side; the admin may point at any LAN host, so no allowlist; the title page's existing **94
capture assertions do not move**; `opencode.json` is never committed.

## 1. Goal

A signed-in family user opens a film or series from browse, sees one control that says what they can
do about it, taps it once, and gets an honest answer — *On its way* the moment the arr accepted it,
*Downloading* only when arr's queue proves there is progress, *Ready to watch* only when a file
exists — and can find that request again later from the account menu, on a phone at 375, in both
themes, without a confirm dialog, a profile picker or a reload.

## 2. What lane 2 ships, and what it does not

**Ships** ([council](./lane-2-requests-council.md) §8, recommendation adopted as written):

1. One `RequestControl` on the title page: a single element between the facts row and the tagline,
   with five labels — *Ask for it*, *On its way*, *Downloading*, *Ready to watch*, *Try again* — plus
   *Asking…* rendered in place while a tap is in flight, and one sentence beneath on failure.
2. One session-gated route, `POST /api/request`, that does **lookup → compare → POST → read back**
   and treats arr's `*ExistsValidator` 400 as success-and-adopt.
3. One `requests` row per title, with a status refreshed from arr on read, bounded server-side by a
   TTL, stale-on-error.
4. `/requests`: a SQLite-only list of every request, reached from the account menu, with the same
   chip, the same sentence and a retry through the same route.
5. The admin's one-time default pair (quality profile + root folder), read from arr and stored once
   on the integration row; unset is a designed state, not a crash.
6. `external_ids` riding the detail fetch that already happens, so a Sonarr lookup can be matched
   exactly instead of trusting the first result.

**Does not ship** (council §1's non-goals; none may be smuggled in as a stub):

- **Notifications** of any kind.
- **Season or episode granularity** — a request is a title, and a series is monitored as Sonarr
  configures it.
- **Multi-instance routing** (a second 4K Radarr/Sonarr is a later lane).
- **Delete or cancel from arr** — deleting stays in arr's own UI.
- **Quotas, an approval queue, a scheduler, a webhook receiver.**
- **A TVDB provider.** Sonarr resolves `tmdb:` on 3.0.10; `external_ids` is a disambiguator, not a
  new upstream.
- **A quality picker.** The admin picks the pair once; the person asking does not.
- **Any background job, poll loop, or new dependency.**
- **Per-row live refresh on `/requests`.** The list is SQLite-only by construction.
- **A browse-like `/requests`.** One column of rows, no poster wall, no discovery, no counts.

## 3. Where the tree is, so this spec does not plan against a memory

Verified on `b5539cf` by reading the files below plus `git log`, `Test-Path` and a recursive
`Select-String`; every fact is reproducible from the path it names.

| Fact | State |
| --- | --- |
| HEAD | `b5539cf`; `git status` clean apart from the two untracked `.scratch/requester/lane-2-*.md` docs |
| `src/server/db/schema/requests.ts` | 7 lines, `export {}` — deliberately empty; the barrel (`schema/index.ts`) already exports it, so a table needs **no barrel edit** |
| `integration.qualityProfileId` / `integration.rootFolder` | exist in `foundation.ts`, both nullable; a grep for `qualityProfileId\|quality_profile_id\|rootFolder\|root_folder` over `src/**` and `scripts/*.mjs` returns **zero** reads or writes — the columns are reserved and never populated |
| The only arr caller | `testIntegration` in `src/server/settings/arr.ts`; `/api/v3` and `X-Api-Key` appear nowhere else in `src/` or `scripts/` |
| `src/server/arr/**` | does not exist |
| `src/app/(app)/requests/**` | does not exist |
| `src/components/request/**` | does not exist |
| `tests/requests.test.ts` | does not exist |
| Title page | `src/app/(app)/browse/[mediaType]/[tmdbId]/page.tsx`, 248 lines, **server component, no `"use client"`, no island**; `MEDIA_TYPES` is a `Record<MediaType, true>`; `detailFor` memoises the detail read for metadata + page |
| Detail fetch | `src/server/metadata/tmdb.ts:311` sends `append_to_response: "credits"` only; `ShelfTitle` (`types.ts`) has no `externalIds` |
| Metadata seam | `index.ts` exports `getRow`, `getShelf`, `getBrowseRows`, `searchTitles`, `getTitleDetail`, `clearRowSnapshots`; `cache.ts` has `readTitle` but the seam does not re-export it |
| The account menu | **there is no account menu**: `src/components/app-nav.tsx` exports `SettingsNavLink` only, and `(app)/layout.tsx` renders the identity as `<span title={name}>` between Settings and Sign out |
| Capture | `npm run capture` = **94 PASS assertions**, 0 FAIL, 47 shots in `docs/evidence/`; 64 `check()` call sites expand through loops; **10 assertions name the title page** (4 of them its width/theme matrix) |
| Capture's arr row | capture already saves a Radarr integration at `http://192.168.1.20:7878` with a fake key, then loads the title matrix — today harmless because nothing calls arr |
| Migrations | two (`0000`, `0001`); `tests/migrations.test.ts` fails if `EXPECTED_MIGRATION_COUNT` (`src/server/db/migrations.ts`) drifts from the journal |
| Settings seam | `settings/index.ts` exports `listIntegrations`, `readIntegrationSecret`, `testIntegration` — the read path lane 2 uses; `normalizeArrBaseUrl` (`settings/url.ts`) returns `{ ok, value }` and rejects non-HTTP, embedded credentials, query and fragment |
| Server actions | house style: `"use server"` modules beside the page (`settings/actions.ts`, `sign-out.ts`, `login/actions.ts`) |
| The seam | `checks` = `npm run build`, `npm test`, `free: []`, `paid: []`; `verify` = seed, capture, widths 375/900, themes light/dark |

Two consequences:

- **The account menu has to be built, not extended.** The council's T4-B names an account menu that
  does not exist. Lane 1 refused a second header link because it shrank the account name; that was
  re-measured on `b5539cf` with the production header (long name, Sign out rendered) and it is worse
  than recorded: a plain `Requests` link takes the name to **0 px** — it does not shrink, it
  disappears. Three arrangements were measured at 375, and only one fits:

  | Arrangement | Needed of 343 px | Account name |
  | --- | --- | --- |
  | Settings + a plain `Requests` link + name + Sign out | — | **0 px** |
  | Settings + menu + Sign out (all three header controls) | **343 px — zero headroom** | 57 px, squeezed |
  | **Settings + menu, with Sign out inside the menu** | **324 px** | 112 px, full |

  So the menu's trigger is the identity element itself, and **Sign out moves into it** while the
  Settings link keeps its place (see §5).
- **Capture will start paying 5 s per title shot** the moment the chip exists, because the saved
  Radarr row points at an unreachable LAN address. The harness needs an arr stub and a re-point
  before the title matrix, in the same commit as the capture work (§7, §8).

**Baseline flaws this lane starts from, in severity order** — what, where, and the condition that
exposes it. The plan fixes them in this order:

1. **A title page offers no way to act.** `[mediaType]/[tmdbId]/page.tsx` ends at the cast list; the
   person can learn about a title and then leave. Exposed by the primary task on any title page.
2. **Nothing remembers that a title was wanted.** There is no table, no row and no word; the same
   title's page looks identical before and after someone asked for it, and a second person cannot
   tell whether the first already did. Exposed by a revisit at any time.
3. **There is no account menu.** `(app)/layout.tsx` renders the identity as inert text with 16px of
   slack at 375, so the only destinations are Settings (admin) and Sign out — and lane 1 measured
   that a *new* header control costs the name its width. Exposed on every page at 375.
4. **The reserved arr columns are never written.** `integration.quality_profile_id` and
   `root_folder` are null forever, so "the admin picks the pair once" has no storage today and the
   unset state would be permanent. Exposed by the first attempt to add a title.
5. **Capture cannot photograph a request surface, and its arr row is a trap.**
   `scripts/capture.mjs` leaves Radarr at `http://192.168.1.20:7878`; the first UI call to arr turns
   every later title shot into a 5 s timeout. Exposed the moment the chip exists.
6. **Old cached payloads have no `external_ids`.** `media_cache` holds payloads written before the
   field existed, so an exact Sonarr match must degrade — without marking them stale and starting a
   refetch loop. Exposed by any title cached before this lane.

## 4. Decisions

Taken in [council](./lane-2-requests-council.md) §6–§8. Nothing here is re-opened; each row is the
chosen option and the one-line reason, not the debate.

| # | Decision | Chosen | Why (one line) | Council |
| --- | --- | --- | --- | --- |
| T1 | Where status truth lives | **A — local `requests` row, refreshed from arr on read, server-bounded TTL, stale-on-error** | The render never waits on arr; an unreachable arr costs a stale word, not a slow page. | §6, §7 |
| T2 | One button or a picker | **A — no picker; the admin picks one pair once and it is visible on `/requests`** | The flip is the product, and nothing is configured before the first tap. | §6, §8 |
| T3 | Two or three words | **Three, and only the third is measured:** `hasFile` ⇒ *Ready to watch*; a queue row ⇒ *Downloading*; in arr without either ⇒ *On its way*. Failure is the chip's mode, not a rung. | `status` is availability, `hasFile` is ownership, the queue is progress — only one of the three is a download word. | §6, §7 |
| T4 | Reach of `/requests` | **B — account menu, SQLite-only, no per-row live refresh, retry through the same idempotent POST** | Somewhere for a request that failed while the person was elsewhere, without a second browse. | §6, §7 |
| T5 | Series identity | **A′ — probe-first: no TVDB call; `external_ids` rides the existing detail fetch so the Sonarr lookup can be matched exactly** | Sonarr 3.0.10 resolves `tmdb:`; the Mandalorian case is the only reason the field exists. | §2, §6 |
| T6 | Who requests | **A — any signed-in user, straight to arr, no approval** | One tap; arr's profiles and monitoring are the brake, and accounts are admin-created. | §6 |
| T7 | Where a failure is repaired | **C — the chip retries, `/requests` states it, one shared copy module** | Retry where the person is looking, with the sentence written once. | §6, §7 |

**The default pair** (T2, council §8): one setup step reads `/qualityprofile` and `/rootfolder`,
stores the admin's chosen pair, and is admin-only. A non-admin who lands on the unset state reads
"Ask your admin to finish request setup."

### The four measurements that changed the shape

From council §2 (live probe, 2026-11-18, run against the user's instances and undone):

1. **A double-tap cannot duplicate.** Both apps answer the second POST with 400
   `MovieExistsValidator` / `SeriesExistsValidator` and change nothing. The app's job is only to
   *recognise* that 400, which removes insert-pending-before-POST and the stranded-row failure.
2. **"Downloading" is not knowable at request time.** The queue row appeared ≈10 s after the POST,
   on a different endpoint; a chip that says Downloading immediately after the tap is guessing.
3. **`status` is availability, not progress** (`released` / `ended`); `hasFile` is ownership; the
   queue is progress. Mapping `status` to a chip is the confidently-wrong answer.
4. **Sonarr resolves `tmdb:`** on 3.0.10 (`tmdb:1399`, `1396`, `82856` all correct; a bogus id is an
   empty array), so no TVDB provider and no extra TMDB call — only `external_ids`, to defend against
   the `tmdb:82856` first-result ambiguity.

### Decisions this spec takes that the council left to the build

Recorded here so the build does not silently choose:

- **Series *Ready to watch* means every monitored episode has a file**
  (`statistics.episodeFileCount > 0 && episodeFileCount >= totalEpisodeCount`) — a strict reading of
  T3's `hasFile`, not a fourth word. A half-downloaded series stays *On its way*: under-claiming is
  the acceptable direction, and a series still airing is literally "on its way". A film keeps
  `hasFile`.
- **The add asks for a search** (`addOptions.searchForMovie: true`,
  `addOptions.searchForMissingEpisodes: true`). The probe used `false` to leave the user's library
  untouched; a product request that starts no search is a row in arr and nothing else.
- **The admin's setup step lives on `/requests`**, because `src/server/settings/**` and the settings
  screen are lane 3's. The title page's unset state only names the problem and, for an admin, links
  there.
- **The chip is interactive in exactly two states** (*Ask for it*, *Try again*). *On its way*,
  *Downloading* and *Ready to watch* render as a `role="status"` element that is not a tab stop —
  no button that does nothing.
- **One route, one POST, an `intent` field** (`"request" | "refresh"`), so the session check and the
  TTL bound cannot diverge between two handlers.
- **`STATUS_TTL_MS = 60_000`**, stamped on every attempt (success or failure). It is the lane's one
  tunable, in `status.ts`.

## 5. Architecture and seams

```
src/
  lib/
    request-copy.ts              the five labels, the busy word, the three arr sentences, the status→word map — the only place a word is written
  server/
    arr/
      client.ts                  arrFetch: the normalised origin from the integration row, X-Api-Key, redirect:"error", 5 s abort, narrow parse, a sentence not an exception
      radarr.ts                  lookup / add / read / queue for films; the *ExistsValidator 400 as success-and-adopt
      sonarr.ts                  the same four for series, plus the tvdbId match
      defaults.ts                /qualityprofile + /rootfolder; read both, store the chosen pair
      status.ts                  the one mapping (hasFile / queue / in arr) and STATUS_TTL_MS
      index.ts                   what src/server/requests imports; nothing else calls arr
    requests/
      store.ts                   the SQLite row: insert-once, adopt, record a word, one, all
      index.ts                   getRequestState / createRequest / refreshRequest / listRequests
    db/schema/requests.ts        one table (§6)
    metadata/tmdb.ts             crossing: append_to_response gains external_ids
    metadata/types.ts            crossing: one optional externalIds field on ShelfTitle
    metadata/cache.ts            crossing: the merge keeps that field
  app/
    api/request/route.ts         the only write path: session, intent, TTL, JSON
    (app)/requests/page.tsx      SQLite-only list, admin setup row, empty and unset states
    (app)/requests/actions.ts    saveRequestDefaults (requireAdmin inside)
    (app)/browse/[mediaType]/[tmdbId]/page.tsx   one import, one element, one prop
  components/
    request/request-control.tsx  the one island: chip, POST, flip, retry, refreshOnMount
    request/request-chip.tsx     the presentational chip: five labels, the busy word, shared by page and list
    app-nav.tsx                  crossing: the account menu (Requests, Sign out) on the identity element
drizzle/0002_*.sql + meta/_journal.json, src/server/db/migrations.ts (count 2 → 3)
tests/requests.test.ts, scripts/arr-stub.mjs, docs/evidence/live-arr.md
```

**The interface the rest of the app learns** — four functions and the arr client's own:

```ts
// src/server/requests — pages and the route call only these
getRequestState({ mediaType, tmdbId }): Promise<RequestState>                    // SQLite only; never a socket
createRequest({ mediaType, tmdbId, tvdbId? }, actor: SessionUser): Promise<RequestState>
refreshRequest({ mediaType, tmdbId }): Promise<RequestState>                     // no socket when fresh
listRequests(): Promise<RequestListItem[]>                                       // SQLite only, newest first

// src/server/arr — the only module that speaks to Radarr or Sonarr
lookupTitle({ mediaType, tmdbId, tvdbId? }): Promise<ArrLookup>                  // absent | in library + arr id | a draft to add
addTitle({ draft, defaults }): Promise<{ arrId: number; already: boolean }>      // 201, or the 400 read as already:true
readTitle({ mediaType, arrId }): Promise<ArrSnapshot>                            // hasFile, episodeFileCount, totalEpisodeCount
readQueue({ mediaType, arrId }): Promise<boolean>                                // one queue row for that arr id?
readDefaults({ mediaType }): Promise<ArrDefaults | null>                          // profiles + root folders; null when unset
saveDefaults({ mediaType, qualityProfileId, rootFolder }): Promise<void>          // caller has already required an admin
```

```ts
export type RequestStatus = "requested" | "downloading" | "ready" | "failed";
export type RequestState = {
  status: RequestStatus | "none";   // "none" is the absence of a row: the chip says Ask for it
  checkedAt: Date | null;
  stale: boolean;                   // the last refresh failed; the word is the stored one
  message: string | null;           // one of the three sentences, or null
};
export type RequestListItem = RequestState & {
  id: string;
  mediaType: MediaType;
  tmdbId: number;
  title: string | null;             // from media_cache; null renders the initial-letter box
  year: number | null;
  posterPath: string | null;
  requestedBy: string | null;       // the first name, resolved in SQLite
  createdAt: Date;
};
type ArrLookup =                    // `draft` is opaque: produced and consumed inside src/server/arr
  | { found: false }
  | { found: true; inLibrary: false; draft: ArrDraft }
  | { found: true; inLibrary: true; arrId: number };
```

Inside those interfaces: the lookup term (`tmdb:{id}` as a `URLSearchParams` value), the POST body,
the absent-title marker, the `tvdbId` match, the 400 translation, the queue read, the TTL, the
mapping and every sentence. No page builds an arr URL, names a profile, sees a key, or knows what
`status: "released"` means.

**Boundaries:**

- **A request starts from a title the app has seen.** The route requires the title to have a
  `media_cache` row or an existing request row before it opens a socket; a well-formed id with
  neither is a 404. That is the guard that keeps an arbitrary integer from spending the admin's key.
- **No caller builds an arr URL.** The origin comes from `normalizeArrBaseUrl(readIntegration(type))`;
  paths are fixed strings; the only caller-supplied value is an integer TMDB id.
- **The route is the only write path.** `createRequest` is called by `POST /api/request` and nowhere
  else. `/requests` retries through the same route.
- **The refresh is server-bounded.** A row whose `status_checked_at` is younger than
  `STATUS_TTL_MS` is answered from SQLite and opens no socket, whoever asks. A failed attempt still
  stamps the time, so a dead arr is asked at most once per TTL.
- **The title page gains exactly one element.** `<RequestControl>` between the facts row and the
  tagline; no banner, card, modal, extra button or settings row. The poster stays the largest
  object and the `h1` the largest type.
- **One word, one writer.** The five labels and the three sentences live in
  `src/lib/request-copy.ts`; the chip, the route's `message` and `/requests` all read that module,
  so the chip and the list cannot describe one failure two ways.
- **No arr body escapes the module.** `client.ts` parses named fields; a failure is a sentence,
  never a response body, a URL or a key — `testIntegration`'s voice, extended.

**Lane crossings, named rather than silent:**

- **`src/server/metadata/**` for exactly one field.** `tmdb.ts` sends
  `append_to_response: "credits,external_ids"`; `types.ts` declares
  `externalIds?: { tvdbId?: number | null }`; `cache.ts`'s merge keeps it. Deliberately,
  `hasDetailPayload` does **not** test for it, so an old cached payload stays fresh and no title
  refetches just to gain the field. `getTitleDetail`'s signature is unchanged. Nothing else in lane
  1 moves.
- **`src/components/app-nav.tsx` for the account menu.** The identity `span[title]` becomes a
  `<button>` that carries the same classes and the same `max-w-[7rem] truncate` box, so the 375 name
  assertion keeps a selector on the same element with the same measured width; the menu holds exactly
  two items, `Requests` and `Sign out`. **Sign out leaves the header** — with it in place the header
  needs 343 of 343 px and squeezes the name to 57 px; inside the menu it needs 324 and the name keeps
  its 112 px. The Settings link keeps its place and its one-tap cost. No second header link.

  The menu is a native `<details>`/`<summary>` pair rather than a client component: it needs no state,
  it is keyboard-operable and Escape-closable by the platform, and it adds no JavaScript to a header
  that currently ships one client component (the nav link) for the active-page underline.
- **`src/app/(app)/browse/[mediaType]/[tmdbId]/page.tsx`** — one import, one element, one prop
  passing `externalIds?.tvdbId`.
- **`src/lib/request-copy.ts`** — new, following `src/lib/integration.ts`'s precedent (a shared
  vocabulary module that a client component can import without pulling `getDb` into the browser).
- **`src/server/db/migrations.ts`** — `EXPECTED_MIGRATION_COUNT` 2 → 3, same commit as the
  migration, or `tests/migrations.test.ts` fails.
- **`scripts/**`** — an arr stub, the request fixtures, and the re-point described in §7.

## 6. Data model

One table in `src/server/db/schema/requests.ts`. No other schema file is edited, and the barrel
already exports the module.

| Column | Type | Why it exists |
| --- | --- | --- |
| `id` | `text` PK | The row handle, and the same shape `integration` uses; a human reading a log can name one request. |
| `media_type` | `text` enum `movie \| tv`, not null | Half of the title's identity; also what decides which arr speaks. |
| `tmdb_id` | `integer`, not null | The other half, and the only id the app already holds when the person taps. |
| `arr_id` | `integer`, **null** | arr's own id, written only from a definite answer (201, an adopted `ExistsValidator` 400, or a lookup that found it in the library). **A row without one is `failed`, never `requested`.** |
| `status` | `text` enum `requested \| downloading \| ready \| failed`, not null, default `requested` | The four stored words. The fifth label, *Ask for it*, is the absence of a row and is never stored. |
| `status_checked_at` | `integer` timestamp, null | When the word was last derived from arr — **attempt** time, success or failure. The TTL gate reads this and nothing else. |
| `status_stale` | `integer` boolean, not null, default `false` | The last refresh failed. Drives the muted line only; it never changes the word. |
| `last_error` | `text`, null | An enum-like id (`unreachable` / `refused` / `rejected`), mapped to a sentence by the copy module. Never a body, a URL or a key. |
| `requested_by` | `text`, null | The user id that asked; `/requests` resolves the first name. No FK — the auth table is better-auth's. |
| `created_at` | `integer` timestamp, not null | When it was asked; the list's order. |
| `updated_at` | `integer` timestamp, not null | The last write of any kind. |

**Unique constraint:** `uniqueIndex("requests_title_unique").on(media_type, tmdb_id)`. It is the
idempotency guard the double-tap and the retry both rely on; an insert is
`INSERT … ON CONFLICT DO NOTHING` followed by a read, so two concurrent taps end with one row and
one arr record.

**Deliberately not stored:**

- **Quality profile and root folder.** The `integration` columns own them (the reserved purpose
  lane 2 finally writes); copying per row drifts the moment the admin changes the pair.
- **Title, year and poster.** Lane 1's `media_cache` owns them; `/requests` joins by
  `(tmdb_id, media_type)`. A missing cache row renders the same initial-letter box the title page
  already uses, with a link back to the title — not a crash and not a duplicate fact.
- **The queue's ETA, size, percentage or protocol.** arr's queue is progress, not the app's record;
  the chip needs one boolean.
- **A season list or per-episode rows.** No season granularity this lane.
- **An arr URL, an API key, or any response body.**

## 7. Evidence that counts as done

**Floor (every commit, real output reported):** `npm test`, `npm run build`. The seam declares no
`free` checks (`checks.free: []`) and no paid ones (`checks.paid: []`), so the free commands lane 1
established are also run and reported: `npx tsc --noEmit`, `node .opencode/tools/base.mjs check .`,
`node .opencode/tools/base.mjs doctor .`. Anything not run is labelled **not run**.

**Unit tests (Vitest), `tests/requests.test.ts`.** The arr is a stub `fetch` injected the way
`testIntegration` already takes one, so every branch is deterministic and no socket is opened:

1. A double-tap that arr rejects with `*ExistsValidator` 400 is **success**, and the row adopts the
   recovered arr id — no second row, no second word.
2. No queue row and no file ⇒ `requested` (*On its way*).
3. A queue row ⇒ `downloading`, and `hasFile` outranks a queue row that has not drained yet.
4. A film with `hasFile` ⇒ `ready`; a series with 1 of 40 episode files ⇒ `requested`, **not**
   `ready`.
5. A stored word younger than `STATUS_TTL_MS` ⇒ the refresh returns it and opens **no socket**,
   whoever asks, twice in a row.
6. arr unreachable ⇒ the stored word survives, `stale` is true, and `status_checked_at` is still
   stamped (so the next attempt waits for the TTL instead of hammering).
7. The lookup's absent marker (`lookup[0].id === 0`) creates; a present id (`id !== 0`) adopts with
   **no POST**.
8. The Sonarr lookup picks the item whose `tvdbId` matches, not the first — and falls back to the
   first, without refetching, when the cached payload has no `external_ids`.
9. A failed create leaves a row with no `arr_id`; the retry reuses that row and the cycle ends with
   one row and one arr record.
10. The add body asks for a search (`searchForMovie` / `searchForMissingEpisodes` true) and names the
    stored profile and root folder.
11. The route answers 401 without a session, 400 on a malformed body, and 404 on a well-formed title
    id the app has never seen (no `media_cache` row and no request row) — **before any arr call** (a
    spy asserts zero calls).
12. The setup step writes the pair for an admin and refuses a non-admin (the action calls
    `requireAdmin`; the test asserts the refusal).
13. `listRequests` makes no arr call at all (a spy on `src/server/arr`), and resolves a name and a
    cached title without a network read.
14. No log line and no route response carries the key, an arr URL, or an arr body — the same shape
    as the existing secret-leak test, extended.

**Capture (`npm run capture`), added assertions and shots.** Capture starts
`scripts/arr-stub.mjs` (the arr equivalent of `SEARCH_STUB`) and writes its URL into the Radarr
integration row **before** the title matrix; the existing `192.168.1.20:7878` row is re-pointed in
the same step. The stub answers lookup/add/title/queue/profile/rootfolder from fixtures, can delay
the POST ~800 ms so the busy state is photographable, and the run asserts it saw the calls.

- **The flip:** the chip's box is within 1 px before, during and after the tap at 375 and 900; the
  busy label renders in place; `aria-busy` is set while busy.
- **All five labels render**, at 375 and 900, light and dark: `title-ask-*`, `title-requested-*`,
  `title-downloading-*`, `title-ready-*`, `title-try-again-*`, plus `title-busy-375-dark` for the
  in-flight word (the four existing `title-*` shots become the ask state and keep their filenames).
- **The chip is the only filled-accent element** in the text column, sits below the facts row and
  above the tagline (DOM order, not a pixel guess), and no chip label is ever `released` or `ended`.
- **`/requests`** at 375/900, light/dark with a mix of four states: one column, no overflow, title
  first, the profile pair visible once, one shared sentence. Plus `requests-empty-375-dark`,
  `requests-unset-375-dark` (admin sees the way to finish; a non-admin sees "Ask your admin to
  finish request setup.") and a retry shot.
- **The account menu:** opens from the identity with Enter, holds exactly two links (`Requests`,
  `Sign out`), Escape closes it and returns focus, and the name's measured width at 375 is unchanged
  from `b5539cf` (the existing legibility assertion is the guard). The header must not overflow at
  375 or 900 in either theme, with the menu closed and open.
- **Keyboard:** the chip is one stop in the ask state and one in the try-again state, zero when
  inert; focus ring visible; after the flip focus lands on the status element and the live region
  announces the word. `docs/evidence/keyboard.md` gains a title pass and a `/requests` pass, every
  stop ringed.
- **The 94 existing assertions pass unchanged** — same names, same selectors. The title page's 10
  keep their text and their four width/theme checks; only the shots change.

**Live arr pass (free, operator-run, writes to the real library, needs explicit approval).**
`scripts/live-arr.mjs`, disposable compose stack on `:3010`, structure-only output, recorded in
`docs/evidence/live-arr.md`; it adds two fixtures (one film, one series with search off) and deletes
them with `deleteFiles=true`, as the council's probe did. It must re-prove, against the real
instances, the facts a stub cannot: that **the exact POST body this app builds** is accepted with
201 by Radarr 5.3.6 and Sonarr 3.0.10 (including `addOptions` and the stored pair); that the repeat
add is a 400 `*ExistsValidator` with no side effect; that the queue row appears ≈10 s later and is
found by the arr id; that `hasFile` flips only after a real import; that `tmdb:` resolves on Sonarr
3.0.10 including `tmdb:82856` (the Mandalorian/Ninja Nonsense case) with the tvdbId match; and that
`/qualityprofile` + `/rootfolder` match `readDefaults`. **Stays stubbed:** every pixel, every
sentence, the TTL, the unset state, the menu, the keyboard pass — anything that must be
reproducible. **Not run** unless the operator says so.

**Gate:** `Rubric: perception`, **target 8**, scored on the chip in its five labels plus the busy
word at 375/900 light/dark, the flip, `/requests` in its four states, the unset state, and the
keyboard read-through, against the council's §5 experience thesis. The scorecard is the only iterate/stop signal; a green
floor does not earn a ship. **Stop conditions:** the target 8 is met; or two consecutive iterations
score no higher; or, if a 10 were demanded (it is not), the ceiling is reported after at most two
attempts; or the budget is spent.

**`usability` is folded in, not run as a second pass.** The three failure sentences are copy on a
rendered surface, and the perception copy read is the probe that judges them; a separate `usability`
gate would score the same strings against a second ladder and produce two numbers for one artifact.
If the perception read cannot name a sentence's defect but the strings still read wrong, the
gatekeeper may open a `usability` pass on the three strings alone — recorded, not routine.

## 8. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| **The ~10 s queue delay makes the chip flicker** through *Downloading* | The route reads the **title**, never the queue, after the POST — so the tap settles on *On its way*, which is true. *Downloading* can only come from a refresh on a later visit. Within one view the chip is monotonic (never backwards, never while busy), and the 60 s TTL keeps the just-written word stable across a reload. |
| **Sonarr's ambiguous `tmdb:` lookup** (The Mandalorian first, Ninja Nonsense second) | Match the lookup item's `tvdbId` to the cached `external_ids.tvdb_id`; fall back to the first item only when the field is absent. With a tvdbId in hand and no match, the answer is a refusal sentence — never a guess that adds the wrong series. |
| **A stale chip claiming progress after arr rejected it** | Only an `arr_id` written from a definite answer makes a row `requested`; a row without one is `failed`. `stale` adds a muted line and never changes the word. A refresh that cannot reach arr cannot promote a state. |
| **The account menu becomes a second browse** | Two items, no counts, no poster wall, no discovery, no per-row refresh (`refreshOnMount={false}` in the list). The retry is one chip, not a row of actions. |
| **`external_ids` missing on an old cached payload** | `hasDetailPayload` deliberately does not test it, so old payloads stay fresh and no refetch loop starts; the Sonarr match falls back to first; test 8 covers it; the next detail visit enriches the payload. |
| **The title page regresses — or gets slower** | The page reads one indexed SQLite row; the only socket is post-paint with a 5 s abort. The chip goes between the facts row and the tagline. The 94 capture assertions keep their names and selectors; the title page's 10 are re-checked before the new shots land. |
| **Capture pays 5 s per title shot against a dead Radarr** | `scripts/arr-stub.mjs` is written into the integration row before the title matrix (replacing `192.168.1.20:7878`), and the run asserts the stub saw the lookup, the POST and the queue read. |
| **A double tap creates two arr records** | arr itself rejects the second POST; the route reads that as success-and-adopt; the unique index makes the row insert-once. Test 1 and test 9. |
| **Any signed-in user spends the admin's arr key** | Accepted by T6, and bounded: fixed path, no caller URL, one write per title, TTL-bounded reads, session checked before the body is parsed. Accounts are admin-created. |
| **A child fills the disk** | Accepted by T6: the unique row caps repeats, arr's profiles and monitoring are the brake, and deleting stays in arr. The cost this lane adds is that asking for a long-running series searches every monitored episode — one tap, one large download, visible on `/requests` and removable only in arr. |
| **The migration count guard** | `EXPECTED_MIGRATION_COUNT` 2 → 3 in the same commit; `tests/migrations.test.ts` is what catches a forgotten bump. |
| **The 60 s TTL is wrong for a real import** | It is one constant in `status.ts`; changing it moves a number, not the shape. Recorded as the lane's tunable. |
| **A key or a real host reaches the tree** | The copy module holds no key; the stub uses a fake one; the live script prints structure only; `.env`, `data/**`, `opencode.json`, `*.local.json`, `*.key`, `*.pem` are off-limits and never committed. |

## 9. Commit plan

Four atomic slices along the seam. Each leaves every link resolvable at the moment its surface is
reachable, and each is independently revertable.

1. **`arr`: the module, the table and the two seams, with no UI.** `schema/requests.ts` + the
   migration + `EXPECTED_MIGRATION_COUNT`; `src/server/arr/{client,radarr,sonarr,defaults,status,index}.ts`;
   `src/server/requests/{store,index}.ts`; `src/lib/request-copy.ts`; `tests/requests.test.ts`
   (tests 1–10, 13). Nothing links to any of it, so no link can dangle. `npm test` proves the seam.
2. **`request-action`: the route and the one island.** `src/app/api/request/route.ts`; route tests
   11 and 14; `src/components/request/{request-control,request-chip}.tsx`; the title page's one
   import and one element; `src/server/metadata/{tmdb,types,cache}.ts` for `external_ids`. A person
   can now request from a title page and see an honest chip. `/requests` does not exist yet and
   nothing points at it.
3. **`requests-list`: the list and the way in.** `src/app/(app)/requests/page.tsx`,
   `src/app/(app)/requests/actions.ts` (the admin pair) with test 12, `src/components/app-nav.tsx`'s
   account menu. The menu's `Requests` item resolves to the page, every row resolves to its title page, and
   the retry calls the same route. Green floor.
4. **`capture`: cover the new surfaces.** `scripts/arr-stub.mjs`, the request fixtures in
   `scripts/seed.mjs`, the stub wiring and the new assertions/shots in `scripts/capture.mjs`, the
   regenerated `docs/evidence/` and `keyboard.md`, and the live-arr script plus its report stub.
   The spec and the decision record travel here, since the evidence they point at is produced here.

## 10. Decision

**Status:** decided by the user on 2026-11-18, in
[lane-2-requests-council.md](./lane-2-requests-council.md) §8, before any code.

- [x] **Adopt the recommendation as written:** T1-A, T2-A, three measured words, T4-B, T5-A′, T6-A,
      T7-C.
- [x] **The default pair is the admin's, picked once:** one setup step reads both lists and stores
      the chosen pair; saving is admin-only; a non-admin on the unset state reads "Ask your admin to
      finish request setup."
- [ ] Reduce to movies only in v1 (drop Sonarr from the lane).
- [ ] Drop `/requests` from v1 (T4-C) and revisit when a second user asks.

**Confirmed by default, not re-opened:** no picker (T2-A); failure is the chip's mode, not a rung
(T3); retry through the same idempotent POST (T7-C); any signed-in user (T6-A).

## 11. As built

Landed on `main` as four slices: `6f98a1b` (arr + store + copy), `80e2ae3` (route, island,
title chip), `21b02f3` (`/requests`, setup step, account menu), `93cb4ae` (capture, stub,
live-arr), then `6bd16f5` closing the first gate's findings. 199 unit tests, 179 capture
assertions, `check` and `doctor` clean.

**First `perception` gate: 7/10, "nearly clean"** (`93cb4ae`). Five named flaws, all on the
evidence rather than the main path: the empty state said the same thing three times; the 375
pair line broke "Sonarr" from its path; the 900-light menu frame was taken mid-transition; the
retry shot had the sticky header painted over the first row; and the four non-populated states
were 375/dark only, with the unconfigured state not shot at all.

**Second gate: 8/10, ship** (`6bd16f5`). All five verified closed on the images. Sixteen new
frames gave every non-populated state 375/900 × light/dark; transitions are disabled for the
run so no frame is mid-paint; the retry shot scrolls to the top first; and the keyboard pass
now covers the empty list and the defaults form. Two nits remain, both below the user's
notice: a middot dangles before "Change" when the pair line wraps at 375, and `/requests`
uses `max-w-3xl` where the shell uses `max-w-5xl`.

**Measured facts that refuted this spec:**

- "the run asserts the stub saw the lookup, the POST and the queue read" (§5, §8) was not
  true of the first run. The stub witness was added in `6bd16f5`: the flip asserts lookup,
  POST and read-back, and the downloading row asserts the queue call.
- "the live region announces the word" (§7) had no assertion. It now checks `role="status"`
  and `aria-live="polite"` on the flipped chip.
- "within 1 px before, during and after the tap at 375 and 900" (§7) measured only before and
  after at 900. The busy measurement was added at 900.
- "an inert chip is not a keyboard stop" (§7) was vacuously true: the page it read had
  already navigated away and showed the ask chip. It now re-opens the ready title and
  requires the chip to be a `p` reading "Ready to watch".
- `requests-unset-*` is the unset chip on a *title page*; the list's unset state is
  `requests-setup-*`. The spec's shot list named the title shot for the list state; the
  generator says which is which.

**What landed differently:** tests live in `tests/request-copy.test.ts` rather than
`tests/requests.test.ts`, and `src/server/arr/payload.ts` exists so `live-arr.mjs` posts the
app's own body instead of a copy. The non-admin branches of the unconfigured and setup cards
are pinned by test rather than photographed: reaching them needs a second account inside the
evidence run.

**Not run here:** `scripts/live-arr.mjs` against real Radarr/Sonarr. It needs an operator,
`--confirm-writes`, and the admin's stored pair; `docs/evidence/live-arr.md` remains the
"Not run" stub until someone does.

## 8. Proactive presence (follow-up)

The original T1 held that *a render never waits on arr*. This follow-up keeps that promise
and adds the answer the chip was missing: whether Radarr/Sonarr already track the title.

| # | Decision | Chosen | Why |
| --- | --- | --- | --- |
| P1 | Where the check runs | **Client probe after paint** (`intent: "probe"`) | The server word paints first; the probe adds a fact or nothing. A failed probe is silent — it never replaces "Ask for it" with an error the person did not provoke. |
| P2 | The word | **`inArr`, only when arr has no file and no queue row** | `Ready to watch` / `Downloading` still win. An app-asked title keeps `On its way`; only a probe-discovered row reads *Already in Radarr* / *Already in Sonarr*. |
| P3 | Persisting discovery | **Adopt a row with `origin: "arr"`** | Reuses the adopt path, so the title appears on `/requests`, its `arr_id` is real, and the normal status TTL keeps it honest. `requestedBy` stays null. |
| P4 | Poster cards | **Cached presence index, refreshed after the response** | Cards cannot probe: twenty cards would be twenty sockets. `syncArrPresence` reads `/movie` and `/series` once per app per **5 min**; `after()` on `/` and `/browse` refreshes a stale index *after* the response. A cold index costs one page view of tags, never a page-view wait. |
| P5 | The card's batch | **`arr_presence` plus request rows with an `arr_id`** | The index answers "arr tracks it"; an accepted request answers the same thing immediately, without waiting for the next snapshot. Plex still wins when both claim a title. |

The index is a snapshot, not a mirror: a title added to arr two minutes ago can be a page
view behind on a *card*. The title page is precise. `presenceCheckedAt` is stamped on failure
too, so a dead arr is retried at most once per TTL, never once per view.

Evidence on the real build: `title-in-arr-{375,900}-{light,dark}.png` and
`poster-in-arr-375-{light,dark}.png`. Eight new capture assertions (404 total): a Dune page
with no request row paints *Ask for it*, then one probe of `/movie?tmdbId=438631` turns it
into *Already in Radarr* with no tap and no POST; the shelf card for the same title reads
*In Radarr* from SQLite and never probes that title again. Unit tests cover the index path
(parse, replace, failure stamp, TTL) in `tests/arr-presence.test.ts`, the probe/adoption
paths in `tests/requests.test.ts`, and the route intent in `tests/request-route.test.ts`.
Migration `0007_sour_mercury` (8 applied); both `:3000` and `:3001` rebuilt and health-checked.