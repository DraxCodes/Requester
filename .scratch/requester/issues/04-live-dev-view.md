# 04 — The live dev view was down for the whole of task 3

**Type:** defect (ops surface)
**Status:** fixed — 2026-11-18, task 4
**Origin:** user report after task 3: `http://draxdesktop.tail53246b.ts.net:3001` unavailable throughout
**Spec:** `../spec.md` §9 (task 3 as built) · **Intent:** `../../docs/ops/live-dev.md`, commit `d9f678f`

## The report

The view on `:3001` is the channel for watching work land in real time, signed in, without interrupting
the workflow. It was not available for the whole of task 3. Last known good: `d9f678f`.

## The cause

Not the build conflict the handoff suspected — that was measured and disproved (see below). The dev
database was a migration behind the code.

- `data/dev/requester.db` was created at 04:36 on 2026-11-18, with migration `0000` applied.
- Task 3 added `drizzle/0001_brief_azazel.sql` (the `shelf` table).
- `npm run dev:live` ran `next dev` alone. Nothing migrated the dev database: `scripts/migrate.mjs`
  had only ever been called by the container entrypoint.
- The home page reads `shelf` on every render, so from the moment task 3's code was in the working
  tree every request to `/` threw:

  ```
  SqliteError: no such table: shelf
    at readShelfSnapshot (src/server/metadata/cache.ts:59)
    at ShelfPage (src/app/(app)/page.tsx:24)
  ```

- `/api/health` returned 200 throughout, because it ran `select 1` — the file opened, the schema was
  never checked, despite the route's docstring claiming a missing migration would show up as not-ready.

Measured directly: putting the dev database back into exactly that state reproduces the 500 on `/` and
the 200 on `/api/health`; applying `0001` brings `/` back to 200, signed in, no input.

## What changed

1. **`scripts/dev-live.mjs`** — the new `npm run dev:live`. Loads the env ladder with `@next/env` (so
   the migration and the server agree on `DATABASE_PATH`), refuses to start when that path is unset or
   names the production database, runs `scripts/migrate.mjs`, then starts `next dev` on `0.0.0.0:3001`.
   The guard canonicalises the path with `realpathSync`, so a symlink or a Windows 8.3 short name does
   not slip past it; `src/server/auth/dev-login.ts` got the same fix, since it holds the authoritative
   copy of the rule. `tests/dev-live.test.ts` pins the migrate-then-serve order, the refusal, and the
   exit code, not just the path comparison.
2. **`src/app/api/health/route.ts`** — counts applied rows in `__drizzle_migrations` and answers 503
   `database schema is not current` when the database is behind `EXPECTED_MIGRATION_COUNT`. A database
   with no migrations table at all reports 0 rather than "unreachable".
   `src/server/db/migrations.ts` holds that literal; `tests/migrations.test.ts` ties it to
   `drizzle/meta/_journal.json` so adding a migration without bumping it fails the suite.
3. **Docs corrected** — `docs/notes/next-16.md` claimed `next dev` and `next build` corrupt each
   other's manifests. On `next 16.4.6`/Turbopack they do not: dev writes `.next/dev/`, the build writes
   `.next/`, and a full build plus `npm run capture` with the dev server running left it serving and
   hot-reloading. The same stale claim in `capture-harness.md`, `windows-powershell.md` and the notes
   index is swept. `docs/ops/live-dev.md` and `docs/notes/sqlite-drizzle.md` carry the new rules.

## Evidence

- Stale state reproduced, then `npm run dev:live` printed `migrations applied to ./data/dev/requester.db`
  and served `/` as 200 over the tailnet name, with a `better-auth.session_token` cookie and no password
  field.
- With the server running, dropping the table and its migration row flipped `/api/health` from 200 to
  **503 `database schema is not current`**, and the log named `1 of 2 migrations applied`; `/` fell back
  to the `no such table` error. Restarting the launcher migrated and restored both.
- Editing the `<h1>` changed the page over the tailnet name with no reload (`hot-reload = WORKS`).
- `npm run capture` — 50/50 with the dev server up; the view answered 200 and stayed signed in after.
- `npm run dev:live` with `DATABASE_PATH=./data/requester.db` exits 1 with the refusal.
- `npm test` 129/129 · `npm run typecheck` clean · `npm run build` exit 0 · `base check .` clean ·
  `base doctor .` no errors.

## Known limit

The probe counts applied migrations; it does not compare their content hashes. Editing an already
applied migration file in place is invisible to it, which is why migrations are append-only here. The
path guard stops accidents (typos, symlinks, short names), not a hard link built on purpose — anyone who
sets `DATABASE_PATH` owns both files.

## Left open

The two databases on this machine (`data/dev/requester.db` and the host `data/requester.db`) were
both one migration behind. The dev one is migrated by the fix above.

**Closed 2026-11-18:** the container was recreated on an image built from the current tree
(`docker compose up -d`, `requester:local`), and the entrypoint applied the pending migration —
`__drizzle_migrations` now holds 2 rows, `shelf` exists, and `/api/health` answers
`200 {"ok":true}`. The running container is no longer the pre-task-3 build. The recreation happened
*after* the live-TMDB evidence run, which used an isolated compose project on `:3010` and left this
container alone while it ran.