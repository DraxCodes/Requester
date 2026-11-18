# Council brief — lane 2: Requests & integrations

**Date:** 2026-11-18 · **Fixed point:** `b5539cf` (lane 1 shipped, `main`, tree clean)
**Repo:** `C:\Users\joelp\code\Requester` · **Seam:** `.opencode/workflow.json`, base `drax-ai-workflow` 0.5.2
**Chair:** `task-orchestrator` on `surplus/deepseek-v4.1-flash-1017#low`

## The question, in one sentence

How should Requester turn a browse title into a Radarr/Sonarr request, and how does that request's
status come back and stay honest — given one signed-in family user, one instance of each arr, and a
title page that already exists with no Request control on it?

## Constraints that cannot move

1. **$0 recurring cost, self-hosted, one container, SQLite.** No queue, no worker, no second service.
2. **`src/server/settings/**` is lane 3's write scope.** Lane 2 reads through
   `src/server/settings/index.ts` only. Lane 2 owns `src/server/arr/**`,
   `src/app/(app)/requests/**`, `src/app/api/request/**`, `src/server/db/schema/requests.ts`.
3. **Lane 1 is shipped at 8/10** and its surface is not re-cut: `/browse`, the title page at
   `/browse/[mediaType]/[tmdbId]`, `src/server/metadata/**`, `src/components/poster/**` all exist
   and pass 153 tests + 94 capture assertions. Lane 2 adds to the title page; it does not redesign it.
4. **Every arr credential is already encrypted at rest** and only ever leaves
   `src/server/settings` as plaintext to a server module. No key reaches a browser or a log.
5. **The admin can point the app at any LAN host.** That is the product (Radarr on a home network),
   so an allowlist is not available; the SSRF posture is "admin-entered host, admin-installed app,
   fixed paths, no caller-supplied URL".
6. **Floor:** `npm test`, `npm run build`, `npx tsc --noEmit`, base `check`/`doctor`.
7. **Seat models route behind an 80% marketplace floor.** Do not propose a new dependency that only
   exists to save a few lines.

## Facts on the ground (verified in this tree, do not re-derive)

- `integration` table (`src/server/db/schema/foundation.ts:24`) is one row per type, with
  `quality_profile_id` and `root_folder` columns that **exist and have never been written by
  anything**. `saveIntegration` (`src/server/settings/integrations.ts:85`) sets label, baseUrl and
  secret only.
- `testIntegration` (`src/server/settings/arr.ts:24`) already does `GET {base}/api/v3/system/status`
  with `X-Api-Key`, `redirect: "error"`, a 5 s abort, and a message per failure kind. That is the
  house style for talking to arr: a sentence, never an exception, never the key.
- `src/server/db/schema/requests.ts` is an empty placeholder with a comment saying the table is lane
  2's to invent.
- The title page (`src/app/(app)/browse/[mediaType]/[tmdbId]/page.tsx`) is a server component. It has
  no client island except none at all — there is no interactive component anywhere on it.
- `src/components/app-nav.tsx` says, with a measurement behind it, that a second header item at 375
  shrank the account name to 22 px. The header currently carries one nav link: Settings.
- The metadata seam exposes `getTitleDetail` returning a `ShelfTitle` (tmdbId, mediaType, title, year,
  overview, runtime, seasons, status, vote, genres, cast, posterPath). **It does not expose a TVDB id.**
- Sonarr does not index by TMDB id. Radarr does (`term=tmdb:603`, `?tmdbId=603`). A series therefore
  needs its TVDB id, which only TMDB's `/tv/{id}/external_ids` knows.
- The parent spec's experience thesis, which this lane inherits: *"the feel-good moment: tapping
  Request and watching the chip flip from 'Request' to 'Requested' in place, no page reload ...
  no modal for what a chip could say"*, copy in plain second person ("Ask for it", "On its way").
- A live Radarr and Sonarr are reachable from the development machine; their URL and key are supplied
  out of band, and a request will be proven against them rather than against a mock.

## Trade-off rows each seat must take a position on

| # | Trade | Options on the table |
| --- | --- | --- |
| **T1** | Where the truth about a request lives | **A** local `requests` row as the record, status refreshed from arr on read with a short TTL and stale-on-error · **B** no local row, ask arr live on every title render · **C** local row plus an arr webhook as the update path |
| **T2** | What the person chooses when they request | **A** nothing — admin defaults, one button · **B** a quality-profile / root-folder picker per request · **C** defaults resolved from arr on the first request and shown as a line the person can change |
| **T3** | The status vocabulary | **A** two states (Requested / Available) · **B** four (Requested → Downloading → Available, plus Failed) · **C** six, adding “In cinemas” / “Partially available” for series |
| **T4** | How `/requests` is reached, if it exists at all | **A** a header item, re-measuring 375 · **B** inside the account menu · **C** no list screen in v1 — status only where the title is · **D** an entry point on the shelf, like browse's |
| **T5** | The series identity problem | **A** extend the metadata seam with a small additive `getExternalIds` (crosses lane 1's directory, recorded) · **B** lane 2's arr module calls TMDB itself · **C** ship movies only in v1 |
| **T6** | Who may request, and whether anyone approves | **A** any signed-in user, straight to arr · **B** any signed-in user, an admin approves on `/requests` · **C** admin only |
| **T7** | A request that fails | **A** the chip becomes a retry on the title page · **B** the row lands on `/requests` with a fix action · **C** both |

## Non-goals (do not smuggle these in)

No notifications (email, push, ntfy). No season or episode granularity — if a series is requested, all
seasons are monitored. No multi-instance routing (a second 4K Radarr is a later lane). No deletion or
cancellation from arr. No per-user quotas. No TVDB as a metadata provider — TMDB stays the only one.
No admin approval queue. No background job or scheduler. No webhook receiver, unless T1-C is chosen.

## What would settle the decision

- **A live round trip** on the supplied Radarr and Sonarr: request a title, watch what the API returns
  before/after, and know from measurement — not from documentation — what "already added", "in queue"
  and "has file" look like, and whether Sonarr accepts a TMDB-named lookup at all.
- **A capture set** of the four states at 375 and 900, light and dark, scored on `perception`.
- **A header measurement at 375** if T4-A is proposed, in the same shape lane 1 used to reject it.
- **A usability read** of the three failure sentences a person will actually meet: arr not configured,
  arr unreachable, arr rejected the key.

## Your brief

You are one seat on a council. Return **at most 400 words**, in this shape, prose not tables:

1. **Proposal** — the shape you would build, in one paragraph, naming the files or modules it lands in.
2. **Why** — the two or three reasons that actually decided it.
3. **Cost** — what the person, the operator and the next agent each pay.
4. **Risk** — the single failure mode most likely to make this lane wrong in six months.
5. **Positions on T1–T7** — one line each, `T1: A — because …`.
6. **What would change your mind.**

Do not write code. Do not write a plan. Do not score an artifact that does not exist. Read files if
you need to; do not read the whole repository.