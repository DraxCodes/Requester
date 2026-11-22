# Council brief — lane 4: ops and update availability

**Date:** 2026-11-22
**Fixed point:** `main` at `e10d1b5` (lane 3 slice 4 committed; tests 250/250, build green,
capture 271/271).
**Convened because** four triggers hold: a new user-facing state (the update row), a new
outbound network transport, it crosses the settings/persistence seam, and more than one
design is credible.

## The question

What should lane 4 ship so that "whether a newer release exists" is answered honestly on a
self-hosted instance — and nothing in the app updates itself?

## What the foundation council already settled (do not reopen)

`.scratch/requester/council.md` §9, decision 2, decided by the user on 2026-11-18:

> a **watcher that only checks whether a newer version exists**. No in-app update action, no
> docker.sock, no host watcher that recreates the container. The user updates manually or runs
> Watchtower externally. This deletes the "flag + host watcher" half of lane 4 and keeps only
> the version/availability display.

The spec repeats it: "`APP_VERSION` baked at build, displayed in admin. Availability check is
lane 4; no action, ever."

## What exists today (read these before proposing)

- `src/app/(app)/settings/page.tsx` — admin-only, sections Keys / Accounts / Instance. Instance
  already shows `Version` (`loadEnv().appVersion`), `Database` (path) and `Schema` (applied vs
  `EXPECTED_MIGRATION_COUNT`).
- `src/server/env.ts` — `appVersion: process.env.APP_VERSION ?? "dev"`; compose sets
  `APP_VERSION: ${APP_VERSION:-local}`; verify config sets `verify`.
- `src/server/settings/store.ts` — `app_setting` key/value (`readSetting`/`writeSetting`), so a
  new cached state needs no migration.
- `src/server/settings/checks.ts` — the stamp precedent: written only for a check that actually
  ran, cleared when the thing it describes changes, rendered as relative past tense, never
  "Connected".
- `src/app/api/health/route.ts` — unauthenticated readiness probe; returns `{ok, version}` and
  deliberately leaks no path or error.
- `docs/ops/runbook.md` — already says the panel shows the running version "and, once that lane
  lands, whether a newer release exists. Nothing in the app updates itself."
- `scripts/backup.mjs`, `docs/ops/backup-restore.md` in `docs/evidence/` — backup and a tested
  restore line already shipped in the skeleton. `docs/ops/{runbook,proxy,live-dev}.md` exist.
- **This repo has no git remote configured** and `package.json` is private/unpublished, so there
  is no canonical release feed today.
- The container: UID 1001, read-only rootfs, no docker socket, outbound HTTPS only, and the
  image copies only `entrypoint.mjs`, `migrate.mjs`, `backup.mjs` from `scripts/`.

## Constraints that cannot move

- One Next process, standalone build, App Router, Tailwind 4, Drizzle + SQLite. **No new
  dependency.** No docker socket, no host watcher, no self-update, no container recreation.
- The availability check must never be able to change the running image. It reports; it does not
  act.
- `/api/health` stays unauthenticated and must not gain the release feed URL or a failure body.
- No secret in any log line, response or render; the update check needs no credential.
- One page (`/settings`), one `perception` gate at 8, one `npm test` + `npm run build`, one
  `npm run capture`.
- Checks are cheap: a settings page load must not block on a slow third-party host for more than
  a short timeout, and a dead feed must not make `/settings` fail.
- Any persisted result is a *stamp*: it may only claim a check that actually ran, and must say
  when.

## Non-goals

Auto-update; Watchtower integration; a docker.sock proxy; changelog rendering; release notes
markup; notifications (Discord/email) about new releases; telemetry or install pings; a version
check on every page or on `/api/health`; per-user preferences; a second settings route; a backup
status row; a database migration.

## Trade-off rows — take a position on each

**R1 — Update source.** (a) GitHub Releases API for an `UPDATE_REPO=owner/repo` env value;
(b) a generic `UPDATE_MANIFEST_URL` returning a small JSON document; (c) both, manifest preferred;
(d) no network — show version only and document how the operator checks. Weigh: hosting burden,
vendor coupling, changelog reach, and the fact that no release feed exists yet.

**R2 — When the check runs.** (a) every settings load; (b) explicit "Check now" only; (c)
opportunistic: use a cached result if younger than a TTL (state the TTL), otherwise check once on
load, plus a manual force. Weigh: freshness, third-party latency on a page load, rate limits,
and the stamp lesson.

**R3 — Where the answer appears.** (a) an `Update` row in the Instance block only; (b) a header
or shelf banner when an update exists; (c) both. Weigh: the panel is used twice a year, the 375
header is already full, and a banner needs state on every route.

**R4 — Honest failure and unknown states.** What does an unconfigured feed, a failed check, a
non-numeric local version (`dev`, `local`, `verify`), and a prerelease tag each say? Which (if
any) takes the danger tone? Name the exact sentences.

**R5 — Version comparison.** Numeric dotted compare, prerelease ordering, a version that is
*ahead* of the feed (a local build), and a feed that returns garbage. What is the safe default
when comparison is not possible?

**R6 — What "ops" still owes.** Backup and restore already shipped. Is there any ops item lane 4
must add (env example, docs, health endpoint), or is the honest answer "docs + the update row,
nothing else"? Name anything you would defer and why.

## Evidence that would settle it

- One option per row, with the accepted cost named.
- The row is photographable in the existing matrix and assertable in one capture run: off,
  up-to-date, update-available, and failed states.
- A test proves a dead/slow feed leaves `/settings` rendering and the stamp unchanged.
- The audit can state: no credential, no write outside `app_setting`, no reachable action, and
  `/api/health` unchanged.

## Seat brief

Each seat returns **at most 400 words**: its own proposal (not a menu), why, cost, the risk it
accepts, and what would change its mind. The experience seat also drafts the experience thesis
in observable terms for `perception` at 8. No seat scores an artifact — none exists yet. No code,
no implementation plan, no edits. Read the files named above.