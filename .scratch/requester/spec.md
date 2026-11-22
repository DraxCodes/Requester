# Spec — Requester: foundation (skeleton)

**Status:** approved 2026-11-18. Tasks 1–3 are built, gated and committed; lane 1 is specced and
awaits its approach decision ([lane-1-browse.md](./lane-1-browse.md) §10).
**Date:** 2026-11-18
**Fixed point:** commit `424289b`
**Council record:** [council.md](./council.md) — decision taken 2026-11-18, Option B with amendments
**ADR:** [0001-skeleton-shape.md](../../docs/adr/0001-skeleton-shape.md) — as-built record for task 1
**Rubric:** the seam's default, `perception`, governs every gate on a rendered surface. `completeness`
applies only when the artifact under review is this document itself, not the app.
**Scope owner:** this spec covers the skeleton only. Features are lanes 1–4 in the council's split.

## 1. Goal

Stand up Requester's skeleton: one deployable Next.js app that boots in Docker against a SQLite volume,
authenticates a family-scale user set with no public signup, carries the screen shell, design tokens and
data seams that the three feature lanes will fill, and passes the seam's floor from the first commit. Done
means a person can `docker compose up --build`, read a setup token from the logs, create an admin account,
and land on an empty but finished-looking app in under a minute — after which Browse, Requests and Admin
can be built as separate lanes without re-cutting the foundation.

## 2. Non-goals

From the user, and unchanged by the council:

- No streaming or playback. No torrent or usenet client — Radarr and Sonarr own that.
- Not a native mobile app; the web UI must be mobile-friendly.
- No in-app TLS termination. A reverse proxy handles HTTPS.
- No public signup. No multi-tenant, no monetisation.
- No managed database, no paid services, no recurring cost of any kind.

Deferred by decision, stated so they are not smuggled in:

- **Invite tokens.** Admin-creates-account only. The `invite_tokens` table shape may be reserved; the flow
  is not built.
- **Background metadata refresh job.** Fetch-on-demand with a TTL cache. No scheduler.
- **Self-update action.** The app may report that a newer version exists. It never updates itself, never
  touches `docker.sock`, and ships no host watcher that recreates containers.
- **TVDB.** TMDB only, with one adapter boundary so a second provider is additive.
- **Lanes 1–4 features.** Poster wall against live TMDB data beyond task 3's cache proof, the request
  flow, quality/root-folder selection, connection-test UI beyond task 3, and user management beyond the
  first admin.
- **CI, metrics, tracing, SSO, MFA, email.**

## 3. Decisions locked

| Area | Decision | Source |
| --- | --- | --- |
| Runtime | Node 22, `bookworm-slim`, Next.js 16 latest stable **pinned**, `output: 'standalone'`, port 3000 | Council T1; shape feasibility |
| Language / UI | TypeScript strict, React, Tailwind 4, vendored shadcn/ui, one variable font | Council T4/T7 |
| Data | SQLite via Drizzle + `better-sqlite3` (WAL), all SQL through Drizzle, no abstraction layer | Council T2 |
| Auth | **Better Auth**, argon2id, Drizzle adapter, server-side sessions, credentials only | User (T3) |
| Accounts | Admin creates accounts. No signup route. Roles: `admin`, `user`. | User |
| First admin | Server-generated setup token on first boot, hash stored, printed once to stdout, required by the form; `/setup` 404s once an admin exists | User |
| Integrations | Rows in a table (type, label, base URL, encrypted secret, default quality profile, root folder). One Radarr and one Sonarr seeded at setup. | User |

> **Amended in task 3.** "Seeded at setup" is satisfied as *presented*, not as pre-created empty rows:
> Settings renders a Radarr card and a Sonarr card on the first visit, and the row is written when a key
> is pasted. A pre-created row with no key would render the same card with no URL, so it would add a
> second empty state without adding a decision. `quality_profile_id` and `root_folder` are columns present
> and unwritten, deliberately deferred to lane 2 with the request flow.
| TMDB | Both credential shapes accepted and detected (v4 JWT Bearer, v3 key param). Server-side only. | User |
| Images | App-owned `/api/img/[...path]` proxy, TMDB allowlist, HTTP caching, 2:3 boxes with blur placeholder | Council S-risk |
| Secrets | API keys encrypted at rest (`secret_enc` + `ENCRYPTION_KEY`), masked to last 4 on display, never logged | Council S1 |
| TLS / proxy | Trust `X-Forwarded-Proto` and `Host`; `BASE_URL` and trusted origins from env; docs for nginx, Nginx Proxy Manager, Caddy | User |
| Self-update | `APP_VERSION` baked at build, displayed in admin. Availability check is lane 4; no action, ever. | User |
| Backup | Nightly gzipped SQLite dump into the volume, plus a tested restore line in the ops doc | User |
| Themes | Light and dark both real; dark is the default | User |
| Package manager | npm — the seam's checks are `npm run build` and `npm test` | Seam |
| Repo | Single app, lanes as route groups and directories, one atomic commit per task | Council T8 |

## 4. The seam's floor

From `.opencode/workflow.json` (base `drax-ai-workflow` 0.4.2, validated by `base doctor`: no errors):

| Check | Command | cwd |
| --- | --- | --- |
| build | `npm run build` | `.` |
| test | `npm test` | `.` |
| free | — (none configured) | — |
| paid | — (none configured) | — |

**The floor was red by absence** when this spec was written: no `package.json`, so both commands failed.
Task 1 closed that — both exist and pass — and no later task may leave them red.

**`verify` is also incomplete, and that is a task deliverable, not a footnote.** The seam declares surface
`web`, widths 375 and 900, themes light and dark — but `seed` and `capture` are empty strings. Until task
2/3 wire them up, no hillclimb score can cite real evidence. Filling them is part of "done".

## 5. Evidence that counts as done

Every line is a command or an observation, not an intention.

**Floor**

1. `npm run build` exits 0 from the repo root.
2. `npm test` exits 0 from the repo root, running Vitest.
3. `docker compose up --build` completes and the app answers `GET /api/health` with `200 {"ok":true}`.

**Container posture**

4. `docker inspect` shows a non-root `User`, a read-only rootfs, and the `/data` mount.
5. `/data` exists and is writable by the runtime UID; the DB file is created on first boot with no
   `SQLITE_CANTOPEN` in the logs.
6. A container restart preserves the database and the session cookie still authenticates. **Proven** —
   `docker compose restart`, then the same cookie re-presented to `GET /` returned 200. See
   `docs/evidence/restart.md`.

**Auth**

7. `Set-Cookie` for the session is `HttpOnly`, `Secure` and `SameSite=Lax` when the request carries
   `X-Forwarded-Proto: https`, asserted by test.
8. Signing in issues a **distinct server-generated** session id per sign-in, and an existing session on
   another device stays valid; a **revoked** session is refused on the next request — both asserted by
   test. (Reworded from "the previous id no longer authenticates", which would sign a phone out every
   time a laptop signed in. See ADR 0001.)
9. Revoking a session makes its cookie 403 on the next request, asserted by test.
10. `GET /setup` returns 404 once an admin exists, after rendering one "Setup complete" card.
11. A route added under `(app)` without the auth guard fails the guard test — the un-bypassable-layout
    claim is proven, not asserted in prose.
12. Submitting the setup form with a wrong token is rejected; with the correct token it creates the admin
    and the token row is deleted.

**SSRF and secrets**

13. `/api/img/[...path]` rejects a non-TMDB URL by test.
14. An integration stored through the UI has no plaintext key in the DB file (`strings` or a sqlite dump
    shows only ciphertext), and the key does not appear in any log line.
15. `GET /api/integrations` (or its server action) never returns a full secret to the client; the masked
    last-4 is what crosses the wire.

**First run and felt quality**

16. From an empty database: setup form → admin created → one combined settings screen (skippable) → app
    shell. Three screens, keyboard-navigable, no fourth screen required to explain anything.
17. Four captures exist at 375 and 900, light and dark, produced by a command recorded in `verify.capture`:
    the empty state, and (from task 3) a poster wall with fixed 2:3 boxes and no layout shift.
18. The empty state renders without a spinner or a full-page skeleton.

**Deployment**

19. `docs/ops/` contains copy-pasteable proxy blocks for nginx, Nginx Proxy Manager and Caddy, each setting
    `X-Forwarded-Proto` and `Host`.
20. The backup timer produces a gzipped dump, and the documented restore line restores a deleted row.
    **Proven with a caveat** — dump and restore both work, but on Docker Desktop the app must be
    stopped for the dump (SQLite `CANTOPEN`, not `BUSY`). The while-running form is **unverified** on
    this machine. See `docs/evidence/backup-restore.md`.

## 6. Experience thesis

From the council, adopted without amendment. It travels into every hillclimb run on this project.

> A first visit with an empty database shows a full-viewport shelf — title, one line ("Nothing requested
> yet — go find something"), search front and center — rendered under a second, never a spinner. First run
> is three screens: create-admin → one combined setup form (TMDB + integrations, skippable, keys masked
> after paste) → poster wall. Every poster occupies a fixed 2:3 box with a blur placeholder, so the
> three-second read is a complete wall even before images land. Copy is plain second-person ("Ask for it",
> "On its way"). The feel-good moment: tapping Request flips the chip in place, no reload. Friction to
> avoid: no login wall before the empty state, no layout shift, no modal where a chip would do, and no
> first-run path that needs a fourth screen to explain itself.

**What an 8 on `perception` will cite:** four captures at 375 and 900, light and dark, of a seeded poster
wall — fixed 2:3 boxes, no CLS, lazy loading below the fold, status chips legible at 375 — plus a keyboard
read-through of the three-screen first run and the request-chip flip in both themes.

**Honest boundary:** the full thesis is not scoreable until the browse lane feeds real posters through the
proxy. Task 3 gets a cached poster wall on screen; the "complete wall even before images land" claim is
only provable once real image latency exists.

## 7. Architecture and seams

```
src/
  app/
    (auth)/login/            login screen
    setup/                   one-time setup, token-gated, self-closing
    (app)/layout.tsx         the single auth guard for every route below it
    (app)/page.tsx           empty state today, poster wall in lane 1
    api/health/              readiness probe
    api/img/[...path]/       TMDB-allowlisted image proxy
  components/
    ui/                      shadcn primitives (vendored)
    poster/                  lane 1
  server/
    db/                      Drizzle client + schema/*.ts (one file per lane)
    auth/                    Better Auth instance + requireUser/requireAdmin
    crypto.ts                AES-GCM for secret_enc
    settings/                encrypted settings read/write, masking
    metadata/                lane 1 (TMDB client + cache)
    arr/                     lane 2 (Radarr/Sonarr clients)
scripts/                     backup, seed, capture
docs/ops/                    compose, proxy, backup/restore runbooks
tests/                       unit + the guard/session/SSRF assertions
```

Rules that keep the lanes from colliding:

- Lane ownership is by **directory**, and each lane owns its own `schema/*.ts` file. `schema/index.ts` is
  the only shared file and only the foundation writes it.
- Server-only modules own every outbound call and every secret. No token, no TMDB key, no arr URL reaches
  a client component.
- Server renders data; client components own query state. That rule is written down before lane 1 starts,
  because browse is where it breaks.
- One auth guard lives in `(app)/layout.tsx`; per-route checks are forbidden as a substitute.

## 8. Data model (skeleton only)

| Table | Purpose | Owner |
| --- | --- | --- |
| `user`, `session`, `account`, `verification` | Better Auth schema, plus `role` and `display_name` on `user` | Foundation |
| `bootstrap` | one row holding the setup-token hash and creation time; deleted when the first admin is created | Foundation |
| `integration` | `id, type ('radarr'\|'sonarr'), label, base_url, secret_enc, quality_profile_id, root_folder, created_at` | Foundation |
| `app_setting` | key/value for settings. Non-secret configuration, plus the TMDB credential as an encrypted `v1.` payload (ADR 0003). | Foundation |
| `media_cache` | `tmdb_id, media_type, payload_json, fetched_at` | Lane 1 (file stubbed) |
| `shelf` | `id, items (ordered json), fetched_at` — the snapshot the wall is showing, with its own TTL. Added in task 3; ADR 0003. | Lane 1 |
| `request` | request state per user per item | Lane 2 (file stubbed) |

No migration framework beyond Drizzle's generated SQL; the DB is created by `drizzle-kit` at image build
time or by a first-boot migrate step, and that choice is made in task 1 and recorded in `docs/ops/`.

## 9. First three tasks

Each task ends in one atomic commit, with the floor green and the security lens applied.

### Task 1 — Foundation: it boots, it authenticates, it deploys

**Goal:** a running container that an admin can log into, with the floor green and the guards proven.

**Build:** Next 16 + TS strict + Tailwind 4 + vendored shadcn; Drizzle + better-sqlite3 on `/data`;
Better Auth with the Drizzle adapter, argon2id, credentials only, `role` on user; `/setup` gated by the
generated token (constant-time compare, attempt-limited, self-closing); `(app)/layout.tsx` guard plus a
`requireAdmin`; `/api/health`; `ENCRYPTION_KEY`-backed `crypto.ts`; multi-stage `Dockerfile` (non-root,
read-only rootfs, `/data` created and chowned **before** `VOLUME`); `compose.yaml` with `./data:/data`;
`serverExternalPackages: ['better-sqlite3']`; tmpfs for `/tmp` and `.next/cache`; vitest config and the
guard/session/cookie tests.

**Evidence:** floor items 1–12 and 20 dry-run (backup script written, not yet scheduled).

**As built — 2026-11-18.** Floor items 1, 2, 3, 4, 5, 7, 9, 10, 11 and 12 verified against the running
container; item 8 reworded and verified; item 6 unproven; item 20 not run (script written only). Two
deviations from this section's wording, both recorded in ADR 0001: the setup token is generated at boot
rather than read from `SETUP_TOKEN`, and `verify.seed`/`verify.capture` were deferred to task 2. Gate
scored the artifact **7/10** on `perception`, with every flaw assigned to task 2 — see
[issues/02-design-pass.md](./issues/02-design-pass.md).

**Escape trigger:** if Better Auth cannot set a Secure cookie behind forwarded headers, or fights the
standalone build, for more than one working day, switch to the copied single-file session reference and
keep the `sessions` table. No new council. Record the switch in the ADR.

### Task 2 — Shell, tokens, empty state, and the captured seam

**Goal:** the first-run experience in the thesis, in both themes, with `verify.seed` and `verify.capture`
no longer empty.

**Build:** design tokens (dark default, light real) written as CSS variables in the Tailwind theme; app
shell (header, search front and center, responsive at 375); empty state copy in second person; the
three-screen first-run path hardened with keyboard navigation; `scripts/seed` and `scripts/capture`
(Playwright) wired into `.opencode/workflow.json` `verify.seed` / `verify.capture`; ADR for the design
token decisions.

**Evidence:** floor items 16–18; four captures committed to `docs/evidence/` and referenced from the
artifact; `verify.seed` and `verify.capture` non-empty and working.

**As built — 2026-11-18 (commit `e6fbb51`).** Scored **8/10** on `perception`, SHIP. `npm run capture`
runs 18 assertions from a disposable database against the real standalone server and writes all four
combinations plus `keyboard.md`. Items 16–18 verified; items 6 and 20 also closed here. Design decisions
in [0002-design-tokens.md](../../docs/adr/0002-design-tokens.md). Two edges the gate named for the next
run: no rendered error-state capture, and no keyboard record from `/setup` or `/login`.

### Task 3 — Trusted data: TMDB, the image proxy, encrypted integrations

**Goal:** real metadata on screen through the proxy, with secrets that are actually encrypted.

**Build:** `src/server/metadata` TMDB client (both credential shapes, server-side, TTL cache into
`media_cache`); `/api/img/[...path]` with the allowlist, caching headers, 2:3 box + blur placeholder
components; settings screen writing `integration` rows and `app_setting`; `secret_enc` round-trip with
masking to last 4; connection test against Radarr/Sonarr returning a plain-language result; the SSRF and
plaintext-secret tests.

**Evidence:** floor items 13–15 and 17 with a cached poster wall; a real `docker compose up` showing a
poster wall sourced from TMDB through the proxy.

**As built — 2026-11-18 (on top of `f046173`).** Scored **7/10** on `perception`, target 8, verdict
**STOP**: three scores at 7 in a row, so the loop closed on the stall clause rather than by reaching the
bar. Items 13–15 and 17 are green — the proxy rejects a non-TMDB path and a traversal path by test, a
saved key is encrypted at rest and comes back as `••••1234`, and `npm run capture` writes 22 shots
(375/900 × light/dark for `/setup`, the empty shelf, the wall and `/settings`) plus `keyboard.md` and
`capture.md`. The first score named six flaws; all six were fixed and re-captured (43/43 assertions). A
second score named four evidence gaps; those were closed too (49/49, settings now 16 keyboard stops
covering both integration forms, and the saved-key state captured). The audit's two code findings were
then fixed as well, leaving **50/50** assertions and 104 tests. What the last score still names is
filed in [issues/03-gate-followups.md](./issues/03-gate-followups.md), led by poster captions that do not
share a baseline when a title wraps. The security lens passed all six claims it was given; it routed two
low findings as code changes (the proxy now requires a session and serves `private`; a saved key is
re-proved masked in the DOM) and two as accepted risks recorded in ADR 0003.

A two-axis review of the diff then closed three standards breaches without changing behaviour: the
seat move was split into its own commit, the never-read `tmdb.credential.kind` row was dropped (the shape
is derived from the value, so it cannot go stale), and `GLOSSARY.md` now states that `app_setting` holds
the encrypted TMDB credential. It also added the missing `shelf` row to the data-model table above and a
test for item 14's log-line half.

Two deviations from this spec's wording, both recorded in the ADRs: setup signs the new admin in and lands
on the shelf, so first run is setup → shelf rather than the `item 16` shape with a combined settings screen;
and the TMDB credential lives in Settings, reached from the empty state's own callout, rather than in the
setup form the council's thesis described.

**Not run at first (verified later the same day):** the live half was unverified when this task
shipped — no TMDB credential existed on the machine, so the poster bytes were real but the metadata
came from a stubbed transport. **Verified 2026-11-18** on a real compose stack: 20 posters from
`/trending/all/week`, every one through `/api/img` and none from the capture fixtures, the key saved
through `/settings` and stored as ciphertext, 12/12 assertions with the run log committed. See
[docs/evidence/live-tmdb.md](../../docs/evidence/live-tmdb.md).

**Follow-up — 2026-11-18, the issue-03 pass.** The four flaws filed in
[issues/03-gate-followups.md](./issues/03-gate-followups.md) were closed in one pass and the
surface re-scored **8/10** on `perception` (target 8, **SHIP**): the caption block is a fixed
two-line title with `year · type` pinned to the card's bottom edge, so every meta row shares one
baseline at both widths and themes; the header shows the first name at 375 and the full name from
`sm` up, one size below the two controls beside it; `/settings` states the encryption promise
once; the setup token field no longer carries a clipping placeholder. `npm run capture` grew from
50 to **54** assertions — three of them measure those claims instead of describing them — and the
suite stays at 129 tests. Two nits and one evidence gap remain, all named on the issue: the
`/setup` sentence that promises an admin panel lane 3 has not built, an empty-state callout that
is 566px inside an 810px column at 900, and no captured hover state. The live TMDB fetch and
`docker compose up` with a live key were paid later the same day — see the paragraph above.

## 10. Risks and their mitigations

| Risk | Mitigation |
| --- | --- |
| `SQLITE_CANTOPEN` on first boot | `/data` created and chowned to the runtime UID in the Dockerfile before `VOLUME`; a build-time or entrypoint smoke hits `/api/health` |
| Secure cookie silently never set behind the proxy | Trusted-origin config from env + the cookie-flag test as a merge gate (item 7) |
| RSC/client boundary thrash in lane 1 | The written rule (server renders data, client owns query state) plus a browse-lane brief that cites it |
| Better Auth against the standalone image | One working day of budget, then the recorded escape trigger |
| A future route skipping the guard | Layout-level guard plus the "unguarded route fails" test |
| Secret leakage into logs or the bundle | Server-only modules, masked DTOs, the plaintext-secret test, and `server-only` imports where applicable |

## 11. Out of scope, next lanes

[Lane 1 Browse & discovery](./lane-1-browse.md) — shipped at 8/10. · [Lane 2 Requests &
integrations](./lane-2-requests.md) — shipped at 8/10. · [Lane 3 Admin](./lane-3-slice-4.md) —
shipped at 8/10 (accounts, check stamps, instance block). · [Lane 4 Ops &
update availability](./lane-4.md) — shipped at 8/10 (the manifest and the Update row; backup
and restore shipped with the skeleton). · [Lane 5 Shows, seasons and
episodes](./lane-5.md) — shipped at 8/10 (season grid, season art, rich episode rows and the
episode page; requested after the original four lanes).
Invite tokens, background refresh, TVDB and self-service password change are later decisions,
each with its own brief and council. None is specced: the next lane needs a user decision
before a brief is written.

## 12. Approval

**Status:** approved by the user on 2026-11-18, with a completeness hillclimb explicitly declined for this
stage ("we can add that as a step later in the tasks where it will get the best value").

- [x] Approve as written and start task 1.
- [ ] Approve with amendments: ______