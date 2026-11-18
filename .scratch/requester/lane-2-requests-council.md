# Council — lane 2: Requests & integrations

**Date:** 2026-11-18
**Fixed point:** `b5539cf` (lane 1 shipped at 8/10, `main`, tree clean)
**Seam:** `.opencode/workflow.json`, base `drax-ai-workflow` 0.5.2
**Brief:** [lane-2-council-brief.md](./lane-2-council-brief.md)
**Status:** recommended — awaiting the user's decision in §8

## Seats

| Seat | Agent | Model | Round 1 | Round 2 |
| --- | --- | --- | --- | --- |
| Chair | `task-orchestrator` | `surplus/deepseek-v4.1-flash-1017#low` | proposal recorded in the brief before the seats answered | triage, live probe, recommendation |
| Shape | `plan-architect` | `surplus/deepseek-v4.1-flash-1017#high` | T4-C (no list), T3-B | moved T4 to B, T3 to A |
| Experience | `quality-gatekeeper` | `surplus/deepseek-v4.1-flash-1017#high` | T4-B, T3-B, drafted the thesis | held T4-B, sharpened T3 |
| Risk | `security-auditor` | `surplus/glm-5.3#high` | T3-A, T4-C | accepted T4-B under two conditions |

No third round. Every seat moved on T4 and T3, and the live probe — not argument — settled
the two rows that had been decided from documentation.

**No visual probe was run.** The questions this council had to settle (where status truth
lives, which vocabulary is honest, where the list is reached) are not questions a screenshot
can answer, and the one that could have been (a header item at 375) was avoided by T4-B.

## 1. Question, constraints, non-goals

**Question.** How should Requester turn a browse title into a Radarr/Sonarr request, and how
does that request's status come back and stay honest — with one signed-in family user, one
instance of each arr, and a title page that deliberately shipped with no Request control?

**Constraints that cannot move** are the brief's §Constraints: $0 recurring, one container,
SQLite, no worker; `src/server/settings/**` is lane 3's; lane 1 is shipped at 8/10 and is not
re-cut; credentials stay encrypted and server-side; the admin may point the app at any LAN
host, so there is no host allowlist; the floor is `npm test` + `npm run build` + tsc + base
`check`/`doctor`.

**Non-goals.** No notifications. No season or episode granularity. No multi-instance routing.
No delete or cancel from arr. No quotas. No TVDB provider. No approval queue. No scheduler.
No webhook receiver.

## 2. Facts established by live probe, 2026-11-18

Run against the user's own instances from this machine, then undone. The probe scripts print
structure only; no key was logged, echoed, committed or left in the tree.

| Fact | Radarr 5.3.6.8612 | Sonarr 3.0.10.1567 |
| --- | --- | --- |
| Library before / after | 1330 movies, 1304 with file → 1330 | 0 matched → 0 |
| Quality profiles | `Any` (1), `Best 10GB` (7) | `Any` (1), `SD` (2), `HD-720p` (3), `HD-1080p` (4), `Ultra-HD` (5), `HD - 720p/1080p` (6) |
| Root folder | `/storage/Movies`, 469 GB free | `/storage/TvShows`, 466 GB free |
| Lookup by TMDB id | `term=tmdb:603` → 1 result, `id: 0` when absent | **`term=tmdb:1399` → the right series**; `tmdb:1396` and `tmdb:82856` likewise; a bogus id returns an empty array |
| Absent-title marker | `lookup[0].id === 0` | `lookup[0].id === 0` |
| Add | `POST /movie` → **201**, `hasFile:false`, `status:"released"` | `POST /series` → **201**, 9 season objects (season 0 = specials), 8 monitored |
| Duplicate add | **400**, `errorCode:"MovieExistsValidator"`, "This movie has already been added" | **400**, `errorCode:"SeriesExistsValidator"`, "This series has already been added" |
| Duplicate side effect | library count unchanged at 1 | unchanged at 1 |
| When is it "downloading" | queue row for that `movieId` appeared **≈10 s after the POST**: `status:"downloading"`, `sizeleft: 2.4 GB`, `timeleft:"00:04:56"`, `protocol:"torrent"` | not probed — the add ran with `searchForMissingEpisodes:false` by the user's choice |
| `movie.status` / `series.status` | `"released"` / `"ended"` — **availability, not download state** | same trap |
| Delete | `DELETE /movie/1331?deleteFiles=true` → 200 | `DELETE /series/175?deleteFiles=true` → 200 |
| Response bodies | echo `attemptedValue`, internal paths, queue internals | same |

Three of these directly contradict the brief:

1. **Sonarr does not need a TVDB id to look a series up.** The brief asserted it did (and the
   shape and experience seats reasoned from that). `term=tmdb:{id}` resolves correctly on
   3.0.10, so the external-ids call the brief proposed is not required.
2. **A double-tap cannot create a duplicate.** Both apps reject the second POST with a
    validation error and change nothing. The risk seat's top failure mode is contained by arr
   itself — but only if the app reads that 400 as "already there", not as failure.
3. **"Downloading" is not knowable at request time.** The queue row is ~10 s late and lives on
   a different endpoint from the title record. A chip that says Downloading immediately after
   the tap is guessing; `status` is availability and must never be mapped to a download word.

One asymmetry worth carrying: `tmdb:82856` returned *The Mandalorian* first and *Ninja
Nonsense* second. First-result-only is right on this instance and not guaranteed. Matching the
lookup result against TMDB's `external_ids.tvdb_id` makes it exact for one extra field on a
request the detail page already makes.

## 3. Proposals (round 1, condensed but faithful)

### Chair — recorded in the brief before any seat answered

One `requests` table as the record of intent; `src/server/arr` as the only module that speaks
to Radarr/Sonarr; one server action behind a small client island on the title page; a
three-word ladder whose truth is refreshed from arr on read with a TTL and stale-on-error;
`/requests` reachable from the account menu rather than the header lane 1 measured; Radarr by
`tmdb:`, and **Sonarr by extending the metadata seam with `getExternalIds`** — the assumption
the probe refuted in §2.

### Shape seat (`plan-architect`)

> One table, one client module, one island. `schema/requests.ts` holds one row per title:
> `(mediaType, tmdbId)` unique, arr's id, who asked, a four-word status, checked-at, and the
> profile and folder actually used. `src/server/arr/client.ts` owns every conversation with
> Radarr and Sonarr — fixed paths, `X-Api-Key`, `redirect:"error"`, abort timeout, a sentence
> rather than an exception, never the key, in `testIntegration`'s voice — and resolves defaults
> from `/qualityprofile` and `/rootfolder` itself, so lane 2 reads no lane-3 column.
> `src/server/requests/index.ts` is the seam: `getState`, `create`, `refresh`.
> `src/app/api/request/route.ts` is one session-gated route. The server component reads SQLite
> only; a small client island, the first on that page, paints the stored word and revalidates
> once through the route. The title page gains one import and one element.
>
> **Why.** The render must never wait on arr: SQLite-then-post-paint-refresh is the only shape
> where an unreachable Radarr costs a stale word instead of a slow page. The chip *is* the lane;
> a list screen, a picker and a webhook each add a surface whose perception cost exceeds its
> value. One arr client keeps arr's vocabulary in one file.
>
> **Cost.** Person: no list (a request made on a phone is found by finding the title again).
> Operator: one migration, plus a silent fallback to arr's first quality profile. Next agent:
> the status mapping is the whole risk surface.
>
> **Risk.** Confidently wrong words. An import blocked, an upgrade queued and a monitor
> switched off all read as "Downloading" to a guessed mapping; Radarr's `hasFile` is not
> Sonarr's. The chip would be certain and false — worse than silence.
>
> **Positions.** T1 A · T2 A · T3 B · T4 C · T5 A · T6 A · T7 A.

### Experience seat (`quality-gatekeeper`)

> The title page gains exactly one interactive component: `RequestControl`, a client island
> mounted in the text column under the facts row and above the tagline. One chip with four
> states; tapping it POSTs to `src/app/api/request/route.ts` and flips in place to whatever the
> route returns — no reload, no toast, no modal. Behind it: the `requests` table and one
> migration, `src/server/arr/{radarr,sonarr,status}.ts` mapping arr payloads to four words and
> owning the three failure sentences, and `src/app/(app)/requests/page.tsx` reached from the
> account menu.
>
> **Why.** The chip is the product; everything behind it must be invisible, which rules out
> anything the person configures before the first tap. Status honesty is the only thing that
> keeps the chip trusted — "Requested" forever is worse than no chip. One vocabulary, written
> once, stops the title page and `/requests` describing the same failure two ways.
>
> **Cost.** Person: no say in the quality profile and cannot see it. Operator: arr's default
> profile and root folder become the real configuration. Next agent: an island, a route, a
> table, and a recorded crossing into lane 1's directory.
>
> **Risk.** Silent disagreement between chip and arr: a row saying Requested that arr never
> accepted. Store arr's own id at the moment the POST succeeds and treat a row without one as
> Failed, never Requested.
>
> **Positions.** T1 A · T2 A · T3 B · T4 B · T5 A · T6 A · T7 C.

### Risk seat (`security-auditor`)

> A local `requests` row is the record of truth, written with a unique constraint on
> `(mediaType, tmdbId)`. A single POST route checks that row first and POSTs from
> `src/server/arr/**` in `testIntegration`'s house style: fixed path, key in `X-Api-Key`,
> `redirect:"error"`, 5 s abort, a sentence per failure — never an exception, never the
> response body. Status refreshes from arr on read with a short TTL, stale-on-error.
>
> **Why.** This is **not an SSRF widening**: the host is admin-entered and normalized (scheme,
> no embedded credentials, no query or fragment), the path is fixed, and no caller-supplied URL
> reaches a socket. What lane 2 adds is an **authenticated-action proxy**: any signed-in user
> can spend the admin's arr key. The constraints are the fixed path, the idempotency row, and
> the local-only posture. Render-time live lookups are a request amplifier. arr responses leak:
> queue and status payloads echo the key and internal paths.
>
> **Cost.** The person pays with a possible retry chip instead of instant truth; the operator
> with one arr write per title and TTL-bounded reads; the next agent with a hard rule to keep.
>
> **Risk.** Duplicate POSTs after a false timeout creating a second queue entry.
>
> **Positions.** T1 A · T2 A · T3 A · T4 C · T5 A · T6 A · T7 A, but only with server-side
> idempotency.

## 4. Critiques (round 2)

**Shape → the others.** "Ready to watch" is a claim the app cannot verify — arr holding a file
is not the person's device playing it, and a file deleted later leaves the chip confidently
wrong. T7-C gives the retry two owners, so the failure sentence will drift between chip and
row. Insert-pending-then-POST with no scheduler leaves a row pending forever after a crash. And
unique(tmdbId) with "failure is a sentence, not a state" leaves a failed row blocking every
retry, with no delete. On T4 it moved: "find the title again" is a dead end on a rotating
shelf, and the account menu is not the header item lane 1 measured out.

**Experience → the others.** Storing the chosen profile on the request row duplicates a fact
lane 3's columns already own, so a retry can replay a deleted profile. One post-paint
revalidate is a single fixed gamble against arr's latency. Insert-pending needs a resolver that
this lane rules out, and it never names the likeliest first-run answer — arr saying "already
added" — which is neither an error nor a new request. On refresh: alive **if monotonic** — one
change per state, never backwards within a view, never while the chip is busy, same width,
polite live region.

**Risk → the others.** Fetching profiles from arr is another authenticated read whose body is
arr internals, and per-row storage drifts when the admin changes defaults. "Confidently wrong
is worse than silence" cuts against stale-on-error: the page will say "On its way" about a
request arr rejected an hour ago. T7-C's per-row retry is a visible write button unless the
route is idempotent. A list of twenty rows fed by the refresh route is twenty arr calls. The
refresh must be bounded **server-side**: if `status_checked_at` is younger than the TTL, the
route returns the stored word and opens no socket.

## 5. Experience thesis

At 375, three seconds into a title page that now has Request, the person can name two things:
what this is, and the one thing they can do about it. The chip is the only filled-accent element
between the poster and the overview — the poster is still the largest object, the `h1` still the
largest type, and nothing new lands above the fold: no banner, no card, no settings row, no
second button. It borrows the existing accent-button recipe, so the page has one primary style
rather than two.

The voice is plain second person, present tense, three words or fewer: **Ask for it → On its
way → Ready to watch**, and **Try again** with one sentence beneath on failure. Sentences sit
under the chip, never above, and never contain "successfully", "please", "oops", "API" or a
version number. The moment that must feel good is the tap: the chip holds its width, shows a
busy label in place so the row does not shift, then settles with only a colour change, focus
staying on it so a keyboard user hears the new state.

The friction to avoid: a confirm dialog, a quality picker, a toast on top of the flip, a chip
that vanishes once requested (leave it, inert and explained), and — the quiet one — a state
that changes with nobody present to see it, so *On its way* and *Ready to watch* must be
distinguishable at a glance on a revisit, not only by reading them.

**Evidence that earns an 8 on `perception`:** the chip in all its states at 375 and 900, light
and dark; the flip captured mid-transition and after; `/requests` with a mix of states; and a
keyboard read-through of tap → focus stays → announced. Scored against this thesis and the
rubric, not against adjectives.

## 6. Value trade-off register

| Trade | What it buys | What it costs | Who feels it | Reversible? | Position | Strongest counter-argument |
| --- | --- | --- | --- | --- | --- | --- |
| **T1** Local row vs live arr read | Title page never waits on arr; "who asked" survives; one place to bound refreshes | A word that can be stale; a migration | Everyone | Yes, ~a day | **A — local row, server-bounded refresh, stale-on-error** | Stale-on-error is a confidently wrong word wearing a muted line |
| **T2** One button vs a picker | The flip the thesis is built on; nothing to configure | The requester cannot see or change the profile | Person, admin | Yes | **A — no picker; the admin picks the pair once, and it is visible on `/requests`** | A family where one person wants 4K and another 720p needs the picker — that is the multi-instance lane's problem, not this one |
| **T3** Two vs three words | Two words are provable from `hasFile` alone | Two words leave the person staring at "On its way" for the length of a download | Person | Yes | **Three, and only the third is measured:** `hasFile` ⇒ *Ready to watch*; a queue row ⇒ *Downloading*; in arr without either ⇒ *On its way*. Failure is the chip's mode, not a rung | A third word that appears ~10 s late, for everyone, is a flicker the rubric will punish |
| **T4** Reach of `/requests` | Somewhere for a request that failed while the person was elsewhere | One more surface to gate and capture | Person | Yes | **B — account menu, SQLite-only, no per-row live refresh, retry through the same idempotent POST** | The list becomes a second browse / a dashboard, and nobody asked for it |
| **T5** Series identity | Exact series matching against Sonarr's ambiguous lookup | One field on a request the detail page already makes | Next agent | Yes | **Probe result first: no TVDB lookup is needed; add `external_ids` to the existing detail fetch to make matching exact** | If Sonarr ever drops `tmdb:` terms this becomes a mandatory call again — recorded so it is not a surprise |
| **T6** Who requests | One tap, no queue, no wait | A family user spends the admin's arrivals budget; no undo in-app | Admin | Yes | **A — any signed-in user, straight to arr; accounts are admin-created** | A child can fill a disk; arr's own profiles and monitoring are the brake, and deleting stays in arr |
| **T7** Where a failure is repaired | Retry where the person is looking | Two owners of one sentence unless the copy is written once | Person | Yes | **C — chip retries, `/requests` states it, one shared sentence module** | The drift the shape seat named is real; it is a copy-discipline cost, paid once |

## 7. Recommendation

Ship **T1-A + T2-A + T3 (three measured words) + T4-B + T5-A′ + T6-A + T7-C**.

One paragraph, in shape terms: a `requests` row per title is the record of intent; `src/server/arr`
is the only module that speaks to either app and the only place the status mapping exists;
`src/app/api/request/route.ts` is one session-gated POST that does **lookup → compare → POST →
read back**, treating arr's `*ExistsValidator` 400 as success-and-adopt rather than failure; the
title page server-renders the stored word and the island revalidates **once**, through a route
that refuses to open a socket when `status_checked_at` is younger than the TTL; `/requests` is a
SQLite-only list reached from the account menu.

Three measurements changed the shape the brief proposed, and each is a reason to prefer this one:

1. **The POST cannot duplicate**, so idempotency is arr's job and the app's job is only to
   *recognise* the 400. That removes the risk seat's top failure mode and removes the
   insert-pending-before-POST ordering its critique depended on — a crash can no longer strand a
   row, because the row is written after a definite answer. A body-less success (client timeout)
   is healed by the next read: lookup finds it, the row is adopted.
2. **`status` is availability, `hasFile` is ownership, the queue is progress** — three different
   fields, and only the third is a download word. Mapping `status` to a chip is the confidently
   wrong answer the shape seat warned about.
3. **Sonarr resolves `tmdb:`**, so the lane needs no TVDB provider and no extra TMDB call —
   only `external_ids` riding the detail fetch that already happens, to defend against the
   Mandalorian case.

**Dissent, recorded.** The shape seat held T3-A to the end on the grounds that `hasFile` yields
two honest words and a fourth is invented; it moved only provisonally. The experience seat held
that failure belongs to the chip rather than the ladder, which is why failure is a mode and not
a rung — that part of its position won. The risk seat's insert-before-POST ordering lost on
measurement, not on argument; if a future probe shows arr accepting a duplicate, it becomes
mandatory again.

**The one thing this council could not settle from evidence** is whether the ~10 s delay before
a queue row appears is a flicker the `perception` gate will punish. The gate decides, not this
document.

## 8. Decision

**Status:** decided by the user on 2026-11-18.

- [x] **Adopt the recommendation as written** (T1-A, T2-A, three measured words, T4-B, T5-A′, T6-A, T7-C).
- [ ] Amend: ______
- [ ] Reduce to movies only in v1 (drop Sonarr from the lane).
- [ ] Drop `/requests` from v1 (T4-C) and revisit when a second user asks.

**Default pair — decided, admin picks once.** On this Radarr the profiles are `Any` (1) and
`Best 10GB` (7), and the app does not guess between them. The lane ships a one-line setup step
that reads both lists and stores the chosen pair; saving it is **admin-only**, and a non-admin
who lands on the unset state gets "Ask your admin to finish request setup."

**Decided by:** the user **on:** 2026-11-18

### Amendment, same day — the account menu did not exist

T4-B named a surface that is not in the tree: `src/components/app-nav.tsx` exports one link, and the
header renders the identity as inert text. The user chose to build it. Measured at 375 with the
production header, three arrangements, after the decision:

| Arrangement | Needed of 343 px | Account name |
| --- | --- | --- |
| Settings + a plain `Requests` link + name + Sign out | — | **0 px** |
| Settings + menu + Sign out (three header controls) | 343 px | 57 px, squeezed |
| **Settings + menu, Sign out inside the menu** | 324 px | 112 px, full |

So the identity element becomes the menu trigger and Sign out moves inside it; Settings keeps its
one-tap link. This is a refinement of T4-B's *reach*, not a new decision: the list, its SQLite-only
rule and its retry path are unchanged.

## 9. Thread-split (write scopes, unchanged from the parent council §8)

| Slice | Owns | Depends on |
| --- | --- | --- |
| `arr` | `src/server/arr/**`, `src/server/db/schema/requests.ts`, migration | — |
| `request-action` | `src/app/api/request/route.ts`, `src/components/request/**`, the title page's one element, `src/server/metadata/tmdb.ts` (`external_ids` only, recorded crossing) | `arr` |
| `requests-list` | `src/app/(app)/requests/**`, the account-menu entry | `arr` |
| `capture` | `scripts/seed.mjs`, `scripts/capture.mjs`, `tests/requests.test.ts`, `docs/evidence/` | all |

`src/server/settings/**` is untouched. Lane 2 reads `listIntegrations` / `readIntegrationSecret`
and writes the `quality_profile_id` / `root_folder` columns through its own arr module, which is
the reserved purpose of those columns.

## 10. Hand-off

`plan-architect` turns §8's decision into `lane-2-requests.md`; the experience thesis in §5
travels into it verbatim, and the `perception` gate later scores the built artifact against
thesis + rubric. Then build, `/code-review`, security audit on the slice, one logical commit per
slice.