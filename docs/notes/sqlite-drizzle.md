# SQLite through Drizzle

Written against `better-sqlite3 13.2.0`, `drizzle-orm 0.45.4`, `drizzle-kit 0.31.11`.

## One connection per process, cached on `globalThis`

`src/server/db/index.ts` keeps the handle at `globalThis.__requesterSqlite`. Next reloads
modules on every edit in dev, so a plain module-level singleton is re-evaluated and leaks
file handles and reopens the WAL. The cache survives reloads; `resetDbCache()` exists for
tests that need a different file.

Two consequences:

- Anything that needs the raw handle (`sqlite.pragma`, `exec`) takes `getSqlite()`, not
  `getDb()`.
- Because the connection is opened once, a changed `DATABASE_PATH` after first use has no
  effect until the process restarts or a test calls `resetDbCache()`.

## The four pragmas are load-bearing

```ts
journal_mode = WAL      // the app reads on nearly every request
foreign_keys = ON       // drizzle does not enable it for you
busy_timeout = 5000     // a metadata refresh overlapping a render
synchronous = NORMAL    // safe under WAL, much faster than FULL
```

`foreign_keys = ON` is the one to remember: SQLite defaults it **off**, so a constraint you
declared is not enforced in any connection that forgets it. `tests/setup.ts` sets it on its
own handle for the same reason.

## Migrations

- `npm run db:generate` — drizzle-kit writes SQL into `drizzle/` from
  `src/server/db/schema/index.ts`. Generating is not applying.
- `npm run db:migrate` — `scripts/migrate.mjs`, run at container start
  (`scripts/entrypoint.mjs`) and at `npm run dev:live` start (`scripts/dev-live.mjs`).
- Tests do not shell out: `tests/setup.ts` creates a temp file and calls drizzle's
  `migrate()` against the same `drizzle/` folder before any app module loads.

A schema change therefore needs the generated SQL committed, or a fresh test file and a
fresh container both fail on a table that exists only in your working copy.

## The dev database is never rebuilt, so it goes stale

`data/dev/requester.db` is created on the first dev run and kept forever, so adding a migration does
**not** touch it. Before that was handled, the home page threw `SqliteError: no such table: shelf` and
answered 500 to every request while `/api/health` returned 200 — `select 1` proved the file opened and
nothing about the schema.

Two pieces of code now keep it current. `scripts/dev-live.mjs` applies migrations before starting the
server, and uses `@next/env` so the migration sees the same `DATABASE_PATH` Next will open. The health
probe compares the applied rows in `__drizzle_migrations` with `EXPECTED_MIGRATION_COUNT`
(`src/server/db/migrations.ts`) and answers 503 when the database is behind.

**A long-running `dev:live` does not pick up a new migration — restart it.** The migration runs once,
before the server listens (`scripts/dev-live.mjs`), and Next only hot-reloads the app code. Pull a
commit that adds a migration (or generate one yourself) and the running server keeps serving the old
schema until you stop and restart `npm run dev:live`; the first query against the new table then fails
with `SqliteError: no such table: <name>`. The health probe will say 503, but only if you ask it — the
page itself answers 500 and the log line names the table. This is exactly how the dev view went stale
on 2026-11-19: `data/dev/requester.db` held 3 of 4 migrations and `/browse/tv/<id>/season/1` 500'd on
`season_cache`. Restart, do not "fix" the database by hand:

```powershell
Get-NetTCPConnection -LocalPort 3001 -State Listen | Select-Object -ExpandProperty OwningProcess
taskkill /PID <pid> /T /F      # the tree: dev-live -> next bin shim -> next-server
npm run dev:live               # loads .env*, migrates, then serves
```

`taskkill /T` matters on Windows: the listener PID is the grandchild, and killing only it leaves
`dev-live` alive but serverless. Verify with `select count(*) from __drizzle_migrations` (should equal
`EXPECTED_MIGRATION_COUNT`) and by opening the page, not by trusting the health probe.

The operator-facing rules — the refusal message, the startup log line, the manual steps — are in
`docs/ops/live-dev.md` § "Schema changes", so they are not repeated here.

`EXPECTED_MIGRATION_COUNT` is a literal because the standalone image does not ship `drizzle/meta/`.
`tests/migrations.test.ts` compares it with `drizzle/meta/_journal.json`, so adding a migration without
bumping it fails the suite. Bump it in the same commit.

## `DATABASE_PATH` defaults differ by environment — deliberately

| Context | Default |
| --- | --- |
| development / test | `./data/requester.db` |
| production | `/data/requester.db` (the compose bind mount) |

`src/server/env.ts:78` resolves it; `drizzle.config.ts` reads the same variable with the
development default. **The dev default is the same file compose mounts as the production
database** when the project root is the mount source. That is why the dev auto sign-in has
a third gate requiring an isolated path — see `docs/ops/live-dev.md` and
`src/server/auth/dev-login.ts`. Never assume "dev" means "somewhere else".

`getSqlite()` creates the parent directory recursively before opening, so a new
`DATABASE_PATH` works without a manual `mkdir`.

## Timestamps are integers in `mode: "timestamp"`

All tables use `integer(..., { mode: "timestamp" })` with a `Date` at the TypeScript edge.
Do not hand-write `Date.now() / 1000`; pass a `Date` and let drizzle convert, or the unit
mismatch appears as dates in 1970.

**The unit is seconds, so a round trip loses the milliseconds.** Reading back a `Date` you
just wrote gives the same second, not the same millisecond: `request.statusCheckedAt` written
at `…969544` reads back as `…969000`, and an assertion of equality fails while the code is
correct. A TTL compared against these columns is therefore accurate to a second, which is why
`STATUS_TTL_MS` (60 s) is not tuned below a second. Assert on `Math.floor(ms / 1000)` when a
test compares a stored timestamp with a clock.

## Ids are text, except the cache

`text("id").primaryKey()` with a UUID generated by the caller (`randomUUID()`), not
`integer` autoincrement. Rows are referenced from URLs and cache keys, so keep them opaque
and unguessable.

`media_cache` is the exception and uses a composite primary key,
`primaryKey({ columns: [tmdbId, mediaType] })` (`src/server/db/schema/media.ts:17`): its
identity is the external pair, not a local id. Look a row up by both columns; a query on
`tmdbId` alone can return a film and a series.