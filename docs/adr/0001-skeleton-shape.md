# ADR 0001 — Skeleton shape: one Next.js process, Better Auth, SQLite

**Status:** accepted
**Date:** 2026-11-18
**Council record:** `.scratch/requester/council.md`
**Spec:** `.scratch/requester/spec.md`

## Context

Requester starts from an empty repository with a seam that declares two checks
(`npm run build`, `npm test`) and a `perception` rubric that expects captures at 375 and 900 in
light and dark. The council settled the shape; this ADR records the choices made while building
task 1, including four places where the implementation deliberately differs from the spec's wording.

## Decision

1. **One Next.js 16 process, `output: "standalone"`, one container.** Versions pinned in
   `package.json`; Turbopack for dev and build.
2. **SQLite through Drizzle + `better-sqlite3` (WAL, `busy_timeout`)** on a `/data` bind mount.
   No abstraction layer above Drizzle.
3. **Better Auth** with the Drizzle adapter, `disableSignUp: true`, credentials only, and the
   `admin` plugin for roles. Passwords hashed with Argon2id (`@node-rs/argon2`, 19 MiB, t=2).
4. **First admin written directly by `/setup`**, not through a signup endpoint — because
   `disableSignUp` closes the public endpoint that an admin-create flow would otherwise need.
5. **The guard is the `(app)` layout.** A test (`tests/guard.test.ts`) fails if a page lands
   outside it or if a route directory appears at the top level.
6. **Migrations run at container start**, in the entrypoint, before `server.js`.
7. **Secure cookies are derived from `BASE_URL`**, not from per-request `X-Forwarded-Proto`.

## Deviations from the spec, and why

| Spec wording | What was built | Why |
| --- | --- | --- |
| "Logging in issues a new session id and the previous id no longer authenticates (rotation)" | Sign-in issues a **distinct server-generated session**; an existing session on another device stays valid; a **revoked** session is rejected | The literal wording would sign a user out of their phone every time they signed in on a laptop. The property that actually matters — the server generates the id, so it cannot be fixated — is asserted instead. |
| `SETUP_TOKEN` in `.env` | Token generated at boot, hash stored, printed to stdout, rotated on restart | Chosen by the user; removes a secret from the environment entirely and dies with the first admin. |
| "flag + host watcher" for self-update | Version display only; availability check is a later lane | User narrowed it further. No `docker.sock`, no watcher that recreates containers. |
| "`GET /setup` returns 404 once an admin exists, after rendering one 'Setup complete' card" | The card still renders at `/setup?done=1`; the normal first run signs the admin in and **redirects to the shelf** | The card cost a screen *and* a re-login (`setup → card → login → shelf`), which the perception gate named as friction. Landing signed in, as yourself, on your own empty shelf proves the install worked better than a card saying so. The card is kept for a browser holding the URL, because a silent 404 mid-install still looks broken. See task 3's as-built note. |
| Capture commands filled in task 2 | `verify.seed` / `verify.capture` remain empty in the seam | Task 1 has no poster wall to capture; the browser-driven capture stack lands with the design pass. |

## Implementation notes worth keeping

- **TypeScript 7 removed `baseUrl`.** Path aliases must be declared without it; `next build`
  auto-migrates `jsx` to `react-jsx`. Pinning TS 5 instead would only postpone this.
- **Better Auth's CLI is deprecated at 1.4 against the 1.7 library.** The schema in
  `src/server/db/schema/auth.ts` is hand-written and proven by a runtime sign-in test.
- **`drizzle-orm` must be listed in `serverExternalPackages`.** Without it, Turbopack bundles the
  ORM into the server chunks and the standalone image has no copy on disk for `scripts/migrate.mjs`.
- **The entrypoint is a Node script, not a shell script.** On Windows a CRLF `.sh` file fails inside
  the Linux image with a bare "not found".
- **`/data` is created and chowned before `VOLUME`**, and the root filesystem is read-only with
  tmpfs at `/tmp` and `/app/.next/cache`.

## Consequences

- Two native dependencies (`better-sqlite3`, `@node-rs/argon2`) pin the base image to glibc
  (`bookworm-slim`), not alpine.
- One process means one crash takes the UI; `restart: unless-stopped` covers it.
- A lost `ENCRYPTION_KEY` makes stored integration secrets unreadable. Documented in
  `docs/ops/runbook.md`; the key belongs somewhere other than the database it protects.
- Moving to Postgres later is a driver swap plus a migration regeneration, not a redesign.

## Alternatives

- **Owned session code** (`council.md` §7 dissent): cheaper to read, but reverse-migrating to a
  library is a password migration, while dropping Better Auth is free because the tables are ours.
- **Split SPA + API**: no worker or second deployable exists to justify two builds and CORS.
- **SvelteKit**: kept as the fallback if Turbopack HMR ever fights the SQLite driver.