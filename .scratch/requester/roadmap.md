# Roadmap — after the 0.1.0 review

**Date:** 2026-11-30
**Fixed point:** `c54913f` (docs/readme screenshots refresh)
**Baseline:** `npm test` 472/472, `npm run typecheck` clean
**Source:** product review of the live dev build at 1440 and 390, plus the repo docs, ADRs, spec
non-goals and the competitor baseline (Seerr/Overseerr/Jellyseerr).

Ordering rule: importance first, then complexity inside each phase. Nothing is scheduled here
that the spec's **Non-goals** rules out — media-server login, multi-instance 4K routing,
blocklists, email and self-update stay refused.

Every phase ends the same way, and a phase is not done until both containers serve it:

```bash
npm test && npm run build
docker compose build requester && docker compose up -d requester   # :3000 production shape
npm run dev:docker:update                                          # :3001 the Dev watcher view
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/     # expect 307, then a 200 on /setup or /
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3001/     # expect 307, then the new UI
```

A visual phase also runs `npm run capture` and commits the new `docs/evidence/` set.

---

## Phase 1 — Nothing looks unfinished

**Why first:** cheap, visible, and it sets the ceiling on how everything after it is perceived.
Four of these are things the eye catches before it reads a word.

| Item | Type | Effort | Notes |
| --- | --- | --- | --- |
| `/requests` heading repeats | Fix | S | `h1` "Requests" + `h2` "Requests" when the list is non-empty. Section becomes "All requests"; the empty-list case keeps "Nothing yet". |
| Hydration mismatch on the chip's sub-line | Fix | S | `checkedLabel` defaults `now = Date.now()` while rendering inside a client island. Thread `now` through `toView()` so server and client compare the same number. |
| Poster rail clips the next card, arrow sits on the artwork | Fix | S | Inset the scroller with a right gutter, or mask-fade the edge. A deliberate peek should leave a whole card's worth of intent, not a cut word. |
| Card metadata baselines do not align | Fix | S | Two-line titles push `2026 · Film · Sci-Fi` down. Reserve two lines (`min-h` on the clamp) so metadata forms a rule across the row. |
| "Checked N minutes ago" under every row | Improvement | S | System-centric noise on every item. Fold into the status chip (title attribute, and only surfaced when `stale`). |
| One marker per state, not one colour | Improvement | S | "Already in Radarr" and "On its way" currently share a yellow dot. Shape per state (dot / ring / check / pulse); shrink the pill. Colour alone fails at a glance and for colour-blind users. |
| Light theme accent is brown, dark theme is amber | Improvement | S | Two different brands in one product. Align the hue. |
| No PWA manifest | Feature | S | `public/manifest.webmanifest` + icons + theme colour. This is a phone-in-one-hand app; it should install to a home screen and open standalone. |
| `npm run verify` | Process | S | typecheck + test + build as one command, matching what the seam declares. |
| CI workflow | Process | S | `.github/workflows/checks.yml`: install, `npm run verify` on push and PR. |

**Acceptance:** 472+ tests green, build clean, no hydration error on a 10-route sweep, both
containers updated.

**As built (2026-11-30).** Shipped: the `/requests` section heading is "All requests"; the chip no
longer renders a clock-derived line (a fresh chip shows no timestamp, a stale one shows the one
honest sentence), which removes the hydration mismatch at its source rather than plumbing a clock
through `toView()`; a web app manifest with 192/512/maskable/apple-touch icons rasterised from
`src/app/icon.svg`, plus `appleWebApp` metadata; a branded root `not-found`; `npm run verify`; and
`.github/workflows/checks.yml`.

Three rows were dropped after reading the source, not the screenshots:

- **Card metadata baselines** are already handled — `min-h-[2lh]` on the title and `mt-auto` on the
  meta row in `poster-card.tsx`. The vision pass could not see it.
- **Rail clipping** is deliberate: `ScrollRail` draws a direction-aware scrim and snaps whole cards.
  The fix would be a design change, not a defect repair, so it belongs in Phase 6 if anywhere.
- **Status marker/light-accent** move to Phase 6. The light accent is `#8f5300` because it has to
  carry white text at 4.5:1; lightening it toward amber breaks contrast. That is a palette job with
  an accessibility constraint, not a one-token fix.

---

## Phase 2 — The chip tells the truth

**Why second:** the ask chip is the product. Today "On its way" is a word that does not change
for six hours, which is the same as no status at all. This phase makes the central object honest,
and its two companions fall out of the same arr client work.

| Item | Type | Effort | Notes |
| --- | --- | --- | --- |
| Download progress in the chip | Feature | M | `GET /api/v3/queue?pageSize=…` per instance, matched by `arr_id`. Chip shows `Downloading · 42% · ~18 min`, falls back to the plain word when the queue has nothing. Progress arrives on the mount refresh and on a person's tap only — no polling loop, no new scheduler. |
| Cancel a request | Feature | M | `DELETE /api/v3/movie/{id}?deleteFiles=true` (Radarr) and `/api/v3/series/{id}` (Sonarr), with a confirm step that says what is removed. Row becomes `cancelled`, not deleted: the household history keeps the fact. Needs `request.status` enum + migration. |
| Tell somebody it landed | Feature | M | Webhook agent (Discord/ntfy/Gotify JSON POST) fired on a `downloading|requested → ready` transition, deduped on the status change. Configured in Settings, encrypted like the other keys, tested with a "send a test" action. Not email: the spec refuses it and so does the thesis. Supersedes nothing — `scripts/notify.mjs` is a dev tool, not this. |

**Schema:** `request.status` gains `cancelled`; `settings`/`vault` gains a notify row.
**Acceptance:** a real Radarr download shows live progress on `/requests` and the title page; a
cancel removes from arr and keeps the row; the webhook fires once per completion.

**As built (2026-11-30).** All three slices shipped, plus two rounds of follow-up on
reported defects:

- **Progress in the chip** (`a5e132e`): the queue read returns `size`/`sizeleft`/`timeleft` for this
  title, so the chip says `Downloading · 42%` with `~18 minutes left`. Progress is derived on the
  same read as the word and is never stored — a percentage in SQLite would outlive the download.
- **Cancel** (`5d5f93c`, `f7c2116`): removes the queue item with `removeFromClient=true` *before*
  deleting the record, because deleting the record alone leaves the client downloading. Row becomes
  `cancelled`, never deleted; files stay on disk and the copy says so.
- **Notify on ready** (`d031a6c`, `270c288`): one webhook, encrypted at rest, masked in every
  response, fired on the transition into Ready. One payload body for Discord (`content`), ntfy
  (`text`) and Gotify (`title`/`message`). Settings has an Alerts card with Save and a real Send a
  test, verified by pointing it at a local receiver and reading the JSON it received.

Two defects the household found inside a day, both fixed:

- **A finished film still said On its way.** The list never re-read a row: only the chip on a title
  page refreshes, and the list sets `refreshOnMount={false}` so twenty rows are not forty sockets.
  `reconcileInFlight` now reads one library and one queue per app (cached a minute) on the list page
  (`e07d4e2`).
- **Turnaround was five minutes plus a manual reload.** The snapshot cache was five minutes and
  nothing re-rendered the page. Cache is now a minute, the household's own Plex index is consulted
  first, and `LiveRefresh` re-renders every 45s while anything is in flight (`b0fae68`). That
  component was imported and never mounted for one commit (`7931953`) — an edit lost to a line-ending
  mismatch, which is why it now carries `data-live-refresh` and render tests.

---

## Phase 3 — Ask for the right amount

| Item | Type | Effort | Notes |
| --- | --- | --- | --- |
| Season-level requests | Feature | L | The title page's series ask is all-or-nothing today; the season page knows owned/missing and has no ask. Add `request.season_scope` (JSON array, null = whole series), a Sonarr `seasons: [{seasonNumber, monitored}]` payload, and an ask control on each season row. Partial availability already exists in `seasonOwnership` — reuse it for the chip's sub-line. |
| Requests: filter, sort, group | Feature | M | Tabs: All / Waiting / Available / Mine. Sort: newest / oldest / status. The page is "everything anyone asked for" and grows without bound; a flat newest-first list stops working at ~30 rows. |
| Search for a title somebody half-remembered | Feature | M | `/search/multi` is strict TMDB. On zero results: strip leading articles and punctuation, retry `movie` and `tv` separately, then offer "did you mean" from the popular cache. This is the README's own promise and it is currently unkept. |

**Schema:** `request.season_scope`.
**Acceptance:** asking for S3 only monitors S3 in Sonarr; partial season shows "3 of 8 owned";
"dune part 2" and "the batman" both land; filter tabs keep their state in the URL.

**As built (2026-11-30).**

- **Season requests** (`3923440`): `request.season_scope` (migration 0008), a Sonarr add body that
  monitors only the seasons asked for with the add-level monitor set to `none`, a per-season ask on
  the season page, and `Season 3` / `Seasons 1–4` in the chip. A row arr already answered for is not
  re-added under a narrower scope — merging is a later lane, and relabelling an existing whole-series
  ask would be a lie.
- **Cut, order, count** (`3f4c5da`): All / Still coming / Ready / Mine as URL-linked cuts with counts,
  and an order switch that puts the word needing a person first.
- **Half-remembered search** (`4bc6409`): the typed words first, the relaxed words second ("The
  Batman" → "Batman"), then the two typed catalogues and a dedupe. Paging never re-asks. No fuzzy
  matching on purpose: a confident wrong film is worse than an empty page.

Known gap, deliberately not in this phase: asking for season 3 of a series that already has a
whole-series row does nothing yet. It needs a Sonarr `PUT /series/{id}` that merges monitoring, and a
row whose scope can grow — a smaller, safer lane than the add path.

---

## Phase 4 — Know your disk

**Why its own phase:** every other phase is additive; this one touches the ask path, the schema
and the admin queue at once, and it is the phase most likely to be wrong about a number. It ships
with a conservative default (warn, never block silently) so a bad estimate annoys rather than
lies.

| Item | Type | Effort | Notes |
| --- | --- | --- | --- |
| Capacity probe | Feature | M | `GET /api/v3/diskspace` on Radarr and Sonarr only, read against the configured root folder. No host-level measurement, no filesystem probe, no second source of truth: the arr that will write the file is the arr that says how much room is left. Cached with a TTL like every other arr read; never blocks a render. Free/peak/total surfaces on the admin panel beside the integration health. |
| Size estimator | Feature | M | Films: the configured maximum size (10 GB today) is the ceiling, so the estimate is `min(10 GB, runtime × per-hour rate for the profile)` and reads "up to 10 GB". Series: from the most recent downloaded episodes of comparable runtime already on disk, scaled by the requested episode count. Falls back to a per-hour figure per quality when there is nothing comparable yet. Displayed as "≈ 12 GB (±40%)" — never as a promise. |
| Warn at ask time, offer a lesser quality | Feature | M | When free space after the request would fall under the configured floor: the ask button gains a second step — "Only 41 GB free. Ask anyway, or ask in 720p?" The lesser options are the quality profiles that already exist in arr; nothing is invented. |
| Approval gate for big asks | Feature | L | A pending request state plus an admin queue: who, what, estimated size, free space, approve/decline. Triggered by an absolute size threshold **and** by a percentage-of-free-space threshold. Defaults: 20 GB absolute, 10% of free space — both admin-configurable. This is also the gate #25 (collections) plugs into. |
| Auto-approve configuration | Feature | S | Global switches: films auto-approve, series auto-approve (default: films on, series off, matching how the household actually behaves), each with its own absolute-size and free-space thresholds. Every threshold is the admin's choice — a household with more disk tunes them up, a household with less tunes them down. A trigger escalates regardless of the switch. |
| Provision quality profiles into arr | Feature | M | The app cannot assume the operator already built Radarr/Sonarr profiles. `POST /api/v3/qualityprofile` with a named preset (e.g. "1080p · 10 GB cap", "720p · efficient") so the "lesser quality" offer in the row above has somewhere to point, and so first-run setup can offer one instead of demanding the operator go build it by hand. Presets are the app's, created only on an explicit admin action, and never overwrite an existing profile. |

**Schema:** `request.status` gains `pending`/`declined`; `request.estimated_bytes`,
`request.decided_by`, `request.decided_at`; config keys for thresholds and auto-approve.
**Acceptance:** with a seeded small disk the ask path warns and offers a lesser profile; a
100 GB collection ask lands in the admin queue; approving it writes to arr and the row leaves the
queue; nothing pends when the switch is on and the size is under both thresholds.

**As built so far (2026-11-30).** The capacity probe is in (`f460764`): `readDiskspace` asks each
arr for `/diskspace`, matches the configured root folder longest-first so a library inside a mount
reads the mount it lives on, and the Integrations page prints "38.2 GB free of 466 GB" per app. The
app still never probes a host.


**As built (2026-12-01).** The estimator, the ask-time warning and the admin's floor shipped in
four commits, verified together and not yet pushed:

- **The estimator** (`ffdd682`): a film costs its chosen profile's megabytes per minute × runtime.
  The rates come from `/qualitydefinition`, not from the profile — a stock profile's own `maxSize`
  is null, which is why the first read returned nothing at all. A title whose runtime browse has
  not cached falls back to the median runtime of the household's films, and every unknown answers
  null instead of a guess.
- **The refusal copy** (`07bbcfe`): one sentence — what it would cost, what it leaves, which disk,
  and the floor it crosses — plus `approxSize`/`exactSize` in `lib/request-copy.ts`. The server
  reads the bytes; the client only formats them.
- **The gate** (`2b7813d`): `createRequest` refuses before anything reaches arr. The first POST
  returns the warning and writes no row; `confirm: true` or an explicit `qualityProfileId` is the
  only way past, and a chosen profile is measured like any other — a smaller file is a decision
  about which copy, not permission to fill the disk. The client renders both ways on, the lesser
  profiles with their sizes, and "Not now", and moves focus to the sentence.
- **The floor** (`b4ff065`): `storage.floorGb` as an app setting (default 20, `0` turns it off) in
  Integrations → Storage. The action repeats the number back, because "Saved." after an edited
  field is the confirmation that hides a typo.

Floor at that HEAD: `tsc --noEmit` clean, **603/603** tests across 54 files, `next build` clean,
and both containers rebuilt from it (images 18:19–18:20). Series are still not estimated:
`readAskWarning` returns null for television on purpose.

**Phase 4 closed (2026-12-15).** The last item — the queue's capture assertion — is in `5a595dd`
(`test(capture): seed a waiting ask and prove the queue`): the verify seed carries a pending row
(`Tom & Jerry`, 12.3 GB, four hours old), the arr stub answers `/api/v3/diskspace` so the
decision line prints the disk, and the run asserts the admin's `Waiting for you` queue, its list
row, the asker's `Waiting for approval` chip and the overview's waiting count. The regenerated
evidence set is committed with this note. Nothing in this phase is still to do.

**As built (2026-12-09).** The approval gate and the auto-approve switches shipped in two commits:
`943ac15` (the row's two new words and four columns, the policy module, the route's approve/decline
intents, and the floor-then-gate order) and `d4bc34d` (the admin's queue on `/requests`, the asker's
two new chip words, the overview stat, and the settings card). Migration `0009` makes
`EXPECTED_MIGRATION_COUNT` 10. Every decision in the plan was taken as recommended and the council
was waived by the user; the plan, its decisions and the two deviations are in
[`lane-12-approval-gate.md`](lane-12-approval-gate.md).

**As built (2026-12-09, series).** The estimator is in, and it is the household's own numbers rather
than the profile's ceiling: `capacity/series.ts` averages each tracked show's `sizeOnDisk` over its
`episodeFileCount` and runtime, keeps shows within ±25% of the requested runtime (newest twelve),
and takes their median bytes-per-minute. Episodes come from the lookup draft's per-season
`statistics` (`totalEpisodeCount`, falling back to `episodeCount`); specials are excluded and a
scope with an un-countable season answers null rather than a partial sum. With nothing comparable on
disk the rate falls back to the profile's megabytes-per-minute. The gate now judges series by the
same two triggers as films once an estimate exists — which is what `D7` in the approval-gate plan
anticipated — and the switch still decides anything that could not be sized. Field detail:
`docs/notes/sonarr-series-fields.md`. Floor after the change: 647 tests, tsc and build clean.

**As built (2026-12-09, thresholds).** The trigger pair is per media type: `approval.capGb` /
`approval.percentOfFree` are the film pair, `approval.tvCapGb` / `approval.tvPercent` the series
pair, and `decideAsk` reads the pair that matches the ask. A series value that was never written
inherits the film value, so a database from before the split keeps the policy it actually had rather
than reverting to 20 GB / 10%. The card on Integrations → Storage carries both pairs in one form, and
the action repeats all four numbers back. No migration: settings are keys. Floor after the change:
651 tests, tsc and build clean.

**As built (2026-12-09, presets).** "Add the presets" on Integrations creates three profiles in that
app — `720p · efficient`, `1080p · efficient`, `1080p · best` — only on an admin's click, and only
where a profile with that name does not exist. Qualities are selected by name against the
instance's own `/qualitydefinition`, so ids always belong to that install, and a preset the
instance cannot express is skipped and named rather than posted empty. One correction to the row
above: arr has no per-profile size cap, so a preset selects qualities and does not cap bytes —
`maxSize` is global per quality. Detail: `docs/notes/arr-quality-profiles.md`. Floor after the
change: 663 tests, tsc and build clean.

Everything is blocked on nothing but time; the numbers above are the design.

**Decisions taken (2026-11-30), so they are not re-litigated:**

1. **Capacity comes from the arrs' `/api/v3/diskspace`** on the configured root folder, and nothing
   else. No host probe, no Plex library total — the arr that writes the file is the arr that knows
   the free space. If Radarr and Sonarr point at different volumes, both are read and the request is
   judged against the volume it will land on.
2. **The estimator is a ceiling, not a median of everything.** Films use the profile's configured
   maximum (10 GB today); series estimate from the most recent downloaded episodes of comparable
   runtime already on disk. Both display as a range and say so.
3. **The app may create quality profiles in arr** (app-owned presets, explicit admin action, never
   overwriting an existing profile). Without that, the "ask in 720p" offer points at nothing on a
   fresh install.
4. **An absolute cap exists and is configurable, default 20 GB.** It sits alongside the
   percentage-of-free-space trigger. Every threshold — cap, percentage, per-media-type auto-approve
   — is the admin's to set, because storage size is a property of the household, not of the app.

---

## Phase 5 — After the ask

| Item | Type | Effort | Notes |
| --- | --- | --- | --- |
| Recently added rail | Feature | S | Home shelf gains "Just added", read from Plex/arr. No new API surface, and it gives the app a reason to be opened when nobody is asking for anything. |
| Calendar page | Feature | L | A real page, not a rail: Sonarr's `/api/v3/calendar` (already parsed in `arr/library.ts` for the vault) plus TMDB `air_date` for requested-but-untracked titles. Week and month views, filtered to what the household asked for, with the same reading discipline as `WeeklyChart` — the caption carries the facts. |
| Issue reporting | Feature | L | "This episode has no audio" → issue row against a title/season/episode, with a short list of reasons and optional note. Admin queue with open/resolved, and the reporter sees the state. The cheapest feature in the roadmap that changes household behaviour, because it replaces a text message with a ticket. |
| Collections request-all | Feature | M | TMDB `belongs_to_collection`; one control adds every missing film, routed through the Phase 4 gate so a 100 GB Bond run needs an approval rather than a surprise. |

**Schema:** `issue`, `issue_comment`; nothing on `request`.
**Acceptance:** the calendar shows this week's episodes and their ownership; an issue opened by a
user appears in the admin queue and can be resolved; requesting a collection posts the estimated
total before the ask is accepted.

**As built so far (2026-12-14, the rail).** The shelf's "Just added" rail shipped in `7f62280`:
the newest twelve titles the household owns, read from the vault's own `library_item.added_at`
(Plex's timestamp, not arr's grab history and not a filesystem probe), drawing from the metadata
cache and filling at most six missing posters in `after()`. It leads the page, takes the type
filter and the search with it, and leaves the page when it is empty — the same rule the TMDB
rails follow. 675/675 tests across 61 files. The lane's decisions, including the three not taken,
are in [`lane-13-after-the-ask.md`](lane-13-after-the-ask.md); the calendar is next in the same
lane.

Still to do in this phase: the calendar page (`/calendar`, links from `/requests`, no header
item — the header was measured at 375), issue reporting, and collections request-all.

---

## Phase 6 — Identity

Runs at the end on purpose: a visual pass before the features land is a pass you do twice. If you
want the morale win sooner, this phase can run in parallel with Phase 4 — they touch different
files (Phase 4 is server/schema, this is `components/` and `globals.css`).

| Item | Type | Effort | Notes |
| --- | --- | --- | --- |
| A mark, and a display face for headings | Improvement | M | The whole identity is currently tracked uppercase text. One committed artefact — a glyph, a logotype, or a display cut used for H1 only — moves the shell out of "default Tailwind" in a single decision. |
| Density at ≥lg | Improvement | M | 3xl H1 + 58ch + 40px gaps reads airy on a phone and empty at 1440. Tighten the vertical rhythm; give `/requests` a three-column row (poster / details / status right-aligned) above `lg`. |
| Empty states with something in them | Improvement | S | Text-only today. The blur-placeholder machinery already exists; a quiet poster-wall backdrop or one drawn artefact carries identity into the emptiest screen. |
| One considered motion moment | Improvement | S | The chip flip is the only transition with intent. Add exactly one more — the rail snapping, or an availability tag fading in. Restraint is right; silence is not. |

**Acceptance:** capture set regenerated in both themes at 1440 and 390; `perception` rubric scores
≥8 on the shelf, title, requests and calendar.

---

## Phase 7 — Hands off

| Item | Type | Effort | Notes |
| --- | --- | --- | --- |
| Plex watchlist sync → requests | Feature | L | Read the household's Plex watchlist on a cron (the app's first background job, so the seam grows one deliberately) and create requests for anything missing, respecting auto-approve, quotas and the Phase 4 gate. Last because it is the one feature that can fill a disk while nobody is looking. |

---

## Deliberately not doing

| Not doing | Because |
| --- | --- |
| JustWatch / streaming-provider availability | The product answers "is it in *our* library", not "where else could I watch it". Right call: it is a different app. |
| Media-server login (Plex/Jellyfin user import) | Spec non-goal; admin-creates-account is the security story. |
| Multi-instance 4K routing | Doubles configuration for a household with one disk. |
| Blocklists, multi-language, SSO, MFA, email | Spec non-goals or cost without household value. |
| Self-update | Spec: the app may report a new version, never perform one. |