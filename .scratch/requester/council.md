# Council — Requester: stack and skeleton shape

**Date:** 2026-11-18
**Fixed point:** commit `424289b` (no app code, no `package.json`, no test setup)
**Seam:** `.opencode/workflow.json`, base `drax-ai-workflow` 0.4.2
**Status:** decided 2026-11-18 — Option B, with amendments recorded in §9

## Seats

| Seat | Agent | Model | Round 1 | Round 2 |
| --- | --- | --- | --- | --- |
| Chair | `task-orchestrator` | `surplus/deepseek-v4.1-flash-1017#low` | option recorded before reading seats | triage, recommendation |
| Shape | `plan-architect` | `surplus/deepseek-v4.1-flash-1017#medium` | proposal | self-corrected on T3 |
| Experience | `quality-gatekeeper` | `surplus/glm-5.3-flash#medium` | proposal + thesis | thesis amended |
| Risk | `security-auditor` | `surplus/claude-sonnet-5#medium` | constraints-first proposal | moved to Better Auth on T3 |

No voting. The chair triages and records dissent. **No visual probe was run**: the decision is stack
shape, no artifact exists to screenshot, and a two-fragment probe could not settle a process
boundary. The `perception` rubric is therefore unscoreable here, and the experience seat scored
nothing, correctly.

## 1. Question, constraints, non-goals

**Question.** Which stack and architectural shape should Requester's skeleton be built in, so that
the described feature set (TMDB browse/search, request-to-Radarr/Sonarr, admin panel, family auth)
can then be built one feature at a time without re-cutting the foundation?

**Constraints that cannot move.**

1. $0 recurring cost. Free API tiers only. Self-hosted, unmanaged database; SQLite explicitly acceptable.
2. Ships as Docker + docker-compose on any x86-64 Linux host. Docker is available on the development
   machine, so "the compose file builds and runs" is evidence, not a claim.
3. Iterate fast: near-instant hot reload. The user watches changes live and sometimes streams
   development, so a fast dev server is first-class.
4. A beautiful, modern UI is a top-tier goal, with poster art that must look good. shadcn is likely.
   Must work at 375px and 900px+, light and dark.
5. Auth: username/password, hashed, admin creates accounts, **no public signup**. Family scale, 2–10
   users. A 2-hour single-use invite token was floated as a candidate.
6. Admin panel: store third-party API tokens and base URLs, test Radarr/Sonarr connections, show and
   trigger container self-update.
7. TMDB is the only required metadata source. TVDB deferred; the user has confirmed TMDB covers it.
8. Seam floor is `npm run build` and `npm test` at repo root. The skeleton must make both exist and pass.

**Non-goals.** No streaming or playback. No torrent/usenet client. Not a native mobile app. No in-app
TLS termination (reverse proxy handles it). No multi-tenant or monetisation. No public signup. No
managed database.

**What would settle it.** `docker compose up --build` serves an authenticated page; `npm run build`
and `npm test` green from root; fast HMR by a stated mechanism; a layout where three feature lanes
have non-overlapping write scopes; first run from empty DB to first admin login in three screens or
fewer.

**Facts established mid-council (verified 2026-11-18).**

1. Lucia's npm package was deprecated in March 2025. `lucia-auth.com` is now a learning resource; the
   maintained deliverable is a single-file session implementation you copy and own. "Lucia-style" no
   longer means installing a library.
2. Auth.js handed maintenance to the Better Auth team (September 2025). Better Auth was acquired by
   Vercel (July 2026), remains MIT and framework-agnostic, same team, first-class Drizzle adapters. It
   is the de facto default self-hosted TS auth library.
3. Next.js 16 is current; pin a major.
4. The seam's checks are written as `npm` commands. Choosing pnpm, Bun or Deno would mean editing the
   seam before task 1 could prove anything.

## 2. Proposals (round 1, verbatim)

### Chair — recorded before reading any seat

Next.js App Router + TypeScript + Tailwind + shadcn/ui + Drizzle + SQLite (`better-sqlite3`, WAL) in
**one container and one process**, auth hand-rolled on argon2id cookie sessions, admin-created accounts
in the skeleton with the invite-token table designed but unbuilt, TMDB-only behind a local cache table,
and background refresh deferred to a jobs module rather than a second service.

### Shape seat (`plan-architect`)

> **Proposal**
> One Next.js 15 process, one container: App Router, React 19, TypeScript, Node 22, `output: 'standalone'`, Turbopack dev, Tailwind 4 + vendored shadcn, Drizzle + better-sqlite3 on a `/data` volume, hand-rolled opaque sessions (32-byte token, sha256 in `sessions`, argon2id via `@node-rs/argon2`), Vitest. Seams: `src/server/{db,auth,metadata,arr}` own every outbound call and every secret; `src/app/(app)/{browse,requests,admin}` are three lane-owned route groups. Deliberately absent: Postgres, invites, background refresh, self-update plumbing, any monorepo.
>
> **Why**
> One deployable means one lockfile, one `npm run build`, and a floor that cannot rot. Server-only modules keep Radarr/Sonarr keys out of the browser bundle. RSC gives poster grids a first paint on a phone without a client fetch waterfall. Every deferral is a one-file insertion point that changes neither the process boundary nor the schema shape, so the three lanes don't collide.
>
> **Cost**
> Native deps (better-sqlite3, sharp) dictate `bookworm-slim`, not alpine; expect a rebuild when the lockfile moves. RSC/client boundaries are the real price — much of month-one debugging will be "why isn't this interactive". One process means one crash takes the UI; a compose restart policy covers it. You own session expiry, rotation and cookie flags — test them once and stop thinking about it.
>
> **Risk**
> Browse is the risky lane if search state splits across server and client. Fix the rule before writing it: server renders data, client owns query state. Mounting `docker.sock` for self-update is root-equivalent on the host; prefer a Watchtower sidecar over handing the app the socket.
>
> **Positions on T1–T8**
> T1: Single full-stack process — yes; cost: no external API until added, so never call your own routes internally.
> T2: SQLite, all SQL through Drizzle, no abstraction — Postgres later is a driver swap plus migration regen, about a day.
> T3: Hand-rolled sessions; cost: you own expiry and rotation, no MFA; `requireUser()` keeps a library swap cheap.
> T4: RSC for shell and reads, client components for interaction; cost: boundary discipline, slower to reason about than pure SPA.
> T5: TMDB-only behind a cache table, TTL + stale-while-revalidate, one in-process queue; no job now, ~2h to add.
> T6: Admin-creates-account; invites are a follow-up reusing the same token shape, cost: one manual step per person.
> T7: Dark-first token layer, 2:3 poster boxes, one variable font, vendored shadcn; cost: no animation library until a page earns it.
> T8: Single app, lanes as directories; cost: a future worker means pnpm workspace conversion, half a day then.
>
> **What would change your mind**
> Postgres needed before the second feature; a second deployable appearing in month one; TMDB limits forcing scheduled refresh over on-read; or live dev feedback unable to survive a container restart.

### Experience seat (`quality-gatekeeper`)

> **Proposal**
> Single-process **Next.js 15 (App Router, React Server Components) + TypeScript**, deployed via the standard `output: "standalone"` Docker image; **SQLite via Drizzle ORM** (better-sqlite3 driver); **Tailwind v4 + shadcn/ui**; **argon2id** hashing with a hand-rolled HttpOnly signed session cookie. TMDB reads go through server-side route handlers backed by a local `media_cache` table. Repo: one app, `src/app` for routes, `src/server` for DB/integrations, `src/components` for UI — three disjoint write lanes (browse, requests/integrations, admin) by folder. Dev loop: `next dev` Turbopack HMR; DB schema changes are Drizzle push, which hot-applies without breaking the session.
>
> **Experience thesis (observable):** A first visit with an empty database shows a full-viewport "shelf" layout — title, one empty-state line ("Nothing requested yet — go find something"), and a search field front and center — rendered in under a second, never a spinner or an error. First run is exactly three screens: create-admin → paste TMDB/Radarr tokens (skippable) → poster grid. The three-second read on every return visit is a poster wall with year badges and request-status chips visible before interaction. Copy is plain and second-person ("Ask for it", "On its way"), never system-speak ("Error 500"). The feel-good moment: tapping Request and watching the chip flip from "Request" to "Requested" in place, no page reload. Friction to avoid: no login wall before the empty state, no layout shift as posters load, no modal for what a chip could say.
>
> **Evidence that earns an 8 on `perception`:** a seeded catalog screenshot set at 375px and 900px+, light and dark (four captures), showing: posters at a fixed 2:3 aspect ratio, no CLS, lazy loading below the fold, status chips legible at 375px; plus a keyboard read-through of the three-screen first run and the request-flip moment captured in both themes.
>
> **Why**
> RSC gives poster-heavy server rendering with tiny client JS; Turbopack HMR survives auth and DB edits because auth is middleware and Drizzle push is live — the stream never goes stale.
>
> **Cost**
> One runtime to learn; Drizzle's query style is SQL-adjacent, not ORM-magic.
>
> **Risk**
> Next major-version churn; mitigation is pinning and the standalone build.
>
> **Positions on T1–T8**
> T1: Single Next.js process; splitting adds a second Dockerfile and CORS for zero felt benefit.
> T2: SQLite forever; Drizzle is the escape hatch — its Postgres driver swap is a config change, no abstraction layer on top.
> T3: Hand-rolled: argon2id + signed cookie; auth libraries solve OAuth/multi-tenant problems we banned.
> T4: RSC-first; posters render server-side, interactivity (request button) is a small client island.
> T5: TMDB-only behind `media_cache`; no background job in the skeleton — fetch-on-demand with `revalidate` TTL; TVDB later = one adapter class, ~a week.
> T6: Admin-creates-only for the skeleton; invite-token is feature lane two — the schema reserves a `invite_tokens` table so it's additive.
> T7: Dark-first cinema tokens: near-black canvas, poster-driven color accents, one motion budget (chip flip only) — encoded in Tailwind theme vars now so re-skinning is token-level, not component-level.
> T8: Single app, no monorepo; branches per feature work fine — the folder lanes prevent write collisions.
>
> **What would change your mind**
> If Turbopack HMR proves unreliable with the SQLite driver during live streaming, SvelteKit is the fallback at equal felt quality. And if the four-capture evidence set above can't be produced from the skeleton, the art direction wasn't actually encoded in tokens — that's the gate.

### Risk seat (`security-auditor`)

> **Proposal**
> Single-process Next.js 15 (App Router) + TypeScript, SQLite via Drizzle, Lucia-style server-side cookie sessions (not hand-rolled), argon2id hashing, Docker non-root, Tailwind+shadcn. Secrets encrypted at rest; self-update is a *flag*, never an in-app docker.sock write.
>
> **Why**
> Every constraint in this brief (secrets for three services, a self-update trigger, phone access via proxy) points at minimizing trust boundaries, not maximizing stack novelty. One process, one session store, one encrypted-secrets table is fewer places for a leaked token or forged cookie to do damage than a split SPA+API would be at family scale.
>
> **Cost**
> Vetted auth lib + encryption-at-rest + correct proxy-trust config add real but bounded setup time now. Refusing in-app docker.sock access means self-update needs a tiny host-side watcher component — one extra moving part, accepted deliberately.
>
> **Risk**
> If skipped: plaintext tokens in SQLite/logs, cookies silently non-Secure behind a misconfigured proxy, and a "self-update" button that is actually a privilege-escalation primitive.
>
> **Positions on T1–T8**
> T1: Single process — fewer cross-origin token hops, smaller CORS/secrets-exposure surface than split SPA+API.
> T2: SQLite-only now; skip a DB abstraction layer for its own sake — it adds an injection-prone escape hatch without a present need; Postgres migration later is a schema job, not a security one.
> T3: Auth library (Lucia/iron-session pattern), not hand-rolled — session fixation/replay bugs are the single most common self-hosted-app vuln class.
> T4: RSC/server rendering for anything touching admin or third-party tokens — keeps credentials out of the client bundle entirely.
> T5: TMDB-only, cached, respecting documented rate limits; a background refresh job is fine in the skeleton only if it's unauthenticated-read-only and can't be triggered by arbitrary user input.
> T6: Admin-creates-account-only for the skeleton. Defer invite tokens — see below.
> T7: shadcn/Tailwind fine, but posters must go through an app-owned, TMDB-allowlisted image proxy, never a client-supplied URL.
> T8: Single repo, route-group write-scopes — a monorepo adds lockfiles/CI surface with no security upside here.
>
> **1. Secrets/blast radius:** encrypt Radarr/Sonarr/TMDB tokens at rest (server-key env var), mask in UI (last 4 chars, step-up re-auth to reveal), never log. Admin compromise = every integration credential plus (if allowed) the update trigger — treat the admin role as root-equivalent: short TTL, step-up auth, no plaintext anywhere.
>
> **2. Sessions:** HttpOnly, Secure, SameSite=Lax; server-side session table for revocation; short sliding lifetime. The app must explicitly trust `X-Forwarded-Proto` from the proxy or Secure cookies silently never get set — verify this in the skeleton, don't assume it.
>
> **3. Invite tokens:** failure modes — weak token entropy, link forwarded to the wrong person, no identity binding, non-atomic use/delete, clock-skew on the 2h expiry. Build later, not in the skeleton; admin-creates-account covers first-run.
>
> **4. Containers:** non-root USER, volume pre-chowned to a fixed UID for the SQLite file, read-only rootfs otherwise. Refuse any path where the authenticated web app mounts or writes to docker.sock — that's container-escape-as-a-feature. Safe shape: app only sets an "update requested" flag; a separate host-level watcher with its own restricted socket access performs the swap.
>
> **5. Red-team top 5:** docker.sock in the web container; plaintext/logged API keys; Secure cookie never set because proxy headers aren't trusted; an open image-proxy usable for SSRF; a first-run admin-bootstrap route left reachable after setup.
>
> **6. Cheap now/expensive later:** encryption-at-rest, proxy-trust config, non-root Dockerfile, session schema, allowlisted image proxy — all near-free now, costly to retrofit. Invite tokens are cheap to add later; building them securely now, under time pressure, is not.
>
> **What would change your mind**
> Evidence the self-update feature truly requires in-process docker.sock access with no workable watcher pattern — I'd still ask for a hard privilege split, not retract the refusal.
>
> **Verdict:** No seat's shape is unsafe by construction as long as it stays single-process + SQLite + server rendering; the one constraint I veto is any in-app code path giving the authenticated web container direct docker.sock write access for self-update.

## 3. Critiques (round 2, verbatim)

### Shape seat

> **1. Where the security findings change your shape**
> Not the route groups; the file count, by about five. Encryption-at-rest adds `src/server/crypto.ts`, a split settings shape (public config vs `secret_enc`), and one `ENCRYPTION_KEY` env — no lane moves. The allowlisted proxy stops being `next/image` config and becomes `/api/img/[...path]` plus a whitelist test, so posters leave TMDB's origin for ours. Proxy-trust is one config line plus one auth-test assertion. Bootstrap becomes a guard inside the setup action (`users` empty), not a hidden route.
>
> **2. Where you were wrong**
> T3. "Hand-rolled" as written meant invented; copy-and-own the session file, and ship the `sessions` table with revocation in the skeleton.
>
> **3. Where you hold**
> T2. Postgres later is a driver swap plus a migration regen; an abstraction now is a second schema nobody tests.
>
> **4. One addition**
> A skeleton test asserting `Set-Cookie` is HttpOnly, Secure and SameSite=Lax when `X-Forwarded-Proto: https` arrives.
>
> **5. Feasibility check**
> Yes, with three snags: `serverExternalPackages: ['better-sqlite3']` or the `.node` binary never reaches standalone output; sharp must be traced too; read-only rootfs needs tmpfs for `/tmp` and `.next/cache`. Most likely first failure: the app boots and hits SQLITE_CANTOPEN on `/data` because the image never created that path as UID 1001. Create and pre-own `/data` in the Dockerfile before `VOLUME`, then boot `node server.js` in a build-time smoke that hits `/api/health`.

### Experience seat

> **First-run thesis under the security additions**
> Screen two must be **one setup form**: TMDB key + Radarr/Sonarr fields grouped, masking (last-4) applied on *display*, not entry — an admin pasting a key never sees it again, so no reveal flow belongs in setup. Step-up re-auth lives only in the admin panel later. Encryption-at-rest is invisible: server key derived at bootstrap from an env secret, no prompt. Still three screens.
>
> **The image proxy**
> Server-proxied images can kill the felt instantness if posters stream one-by-one at 375px. The skeleton must: fixed 2:3 boxes sized before bytes arrive (zero CLS), a deterministic blur-placeholder in the box, HTTP caching (`s/max-age`) so the proxy is a first-visit cost only. Failure mode: a poster wall of grey boxes on mobile data — the three-second read becomes a loading read.
>
> **Bootstrap route**
> Closing itself is a felt moment: after first admin login the route should render a plain "Setup complete" card, then 404. If it silently 404s mid-run on a stream, it looks broken; the one-time card proves it worked.
>
> **Where I was wrong**
> Nothing structural — but I omitted proxy-trust for Secure cookies; if that's skipped, the login page silently never sets a session: iteration loop break, not just a vuln.
>
> **Where I hold**
> Admin-creates-only, T6. Invites are weak entropy with no identity binding at family scale where the admin *sees* everyone.
>
> **Thesis amendment**
> A first visit with an empty database shows a full-viewport shelf — title, one line ("Nothing requested yet — go find something"), search front and center — rendered under a second, never a spinner. First run is three screens: create-admin → one combined setup form (TMDB + integrations, skippable, keys masked after paste) → poster wall. Every poster occupies a fixed 2:3 box with a blur placeholder, so the three-second read is a complete wall even before images land. Copy is plain second-person ("Ask for it", "On its way"). The feel-good moment: tapping Request flips the chip in place, no reload. Friction to avoid: no login wall before the empty state, no layout shift, no modal where a chip would do, and no first-run path that needs a fourth screen to explain itself.

### Risk seat

> **1. T3 revisited:** (b) Add Better Auth as a dependency. "Lucia-style" was already a copy-and-own session table with argon2id, which is exactly what Lucia's own deprecation now forces everyone to hand-roll badly over time; a maintained, framework-agnostic library with Drizzle adapters beats re-auditing hand-rolled cookie code every feature cycle. Acceptance evidence: a session-fixation/rotation test (new session id issued on login, old id rejected) passes in CI — hand-rolled code regressing silently is the vulnerable path, not the dependency.
>
> **2. Ranked:**
> - Session revocation table — skeleton-must. Test: revoking one session 403s its cookie on next request.
> - Proxy-trust/X-Forwarded-Proto — skeleton-must. Test: Secure-flagged cookie is set when the app runs behind a plain-HTTP-to-proxy link.
> - Unreachable-after-setup bootstrap — skeleton-must. Test: hitting `/setup` after one admin exists returns 404/redirect, not the form.
> - Allowlisted image proxy — skeleton-must. Test: a non-TMDB URL passed to the proxy route is rejected.
> - Non-root/read-only container — skeleton-must. Test: `docker inspect` shows non-root USER and the rootfs flag.
> - Encryption-at-rest for tokens — lane (admin feature), but its column/shape must be decided now so it isn't a migration later.
>
> **3. Shared invariant abuse:** Six months in, "just one more admin route" gets added without the `requireUser()`/auth-middleware wrapper because it's a single process with no route-group enforcement — an unauthenticated endpoint leaking Radarr/TMDB config is the likely incident. Structural guard: a single, un-bypassable middleware/layout that every route under `(app)` and `(admin)` passes through, so a forgotten per-route check can't happen.
>
> **4. Where I was wrong:** T3 — I named "Lucia" as if it were still an installable library; it isn't, and the actual choice (Better Auth vs. own session code) is a different decision than I stated.
>
> **5. Where I hold:** T6 — admin-creates-account-only for the skeleton, invite tokens deferred. "A 2-hour single-use token is a feature with its own threat model (entropy, binding, atomic deletion); building it securely under skeleton time pressure is how it ships insecurely."

## 4. Experience thesis (final — travels into the spec)

A first visit with an empty database shows a full-viewport shelf — title, one line ("Nothing requested
yet — go find something"), search front and center — rendered under a second, never a spinner. First run
is three screens: create-admin → one combined setup form (TMDB + integrations, skippable, keys masked
after paste) → poster wall. Every poster occupies a fixed 2:3 box with a blur placeholder, so the
three-second read is a complete wall even before images land. Copy is plain second-person ("Ask for it",
"On its way"). The feel-good moment: tapping Request flips the chip in place, no reload. Friction to
avoid: no login wall before the empty state, no layout shift, no modal where a chip would do, and no
first-run path that needs a fourth screen to explain itself.

**Evidence that earns an 8 on `perception`:** four captures at 375 and 900, light and dark, of a seeded
poster wall — fixed 2:3 boxes, no CLS, lazy loading below the fold, status chips legible at 375; plus a
keyboard read-through of the three-screen first run and the request-chip flip, in both themes.

## 5. Value trade-off register

| Trade | What it buys | What it costs | Who feels it | Reversible? | Position | Strongest counter-argument |
| --- | --- | --- | --- | --- | --- | --- |
| **T1** Single process vs split SPA + API | One image, one lockfile, one build; no CORS, no internal HTTP | No external API surface; a crash takes the UI; never call your own routes | Everyone, every deploy | Yes, ~2 days | **Single Next.js process** | If a second deployable appears in month one (worker, scraper), the split was the cheaper start |
| **T2** SQLite vs Postgres | Zero ops, one file, one volume | Single-writer; a future multi-instance is blocked | Ops | Yes, ~1 day + migration | **SQLite forever, all SQL through Drizzle, no abstraction layer** | WAL contention under a background refresh job is the one thing that could force Postgres early |
| **T3** Better Auth vs copy-and-own sessions | Library: rotation/CSRF/rate-limit solved, admin user management included. Owned: ~200 readable lines, no dependency | Library: schema + upgrade churn + governance. Owned: silent regressions are yours to prevent | Security, and the solo dev reading the code | **Asymmetric** — library→owned is trivial (data is ours); owned→library is a password migration | **Better Auth (chair tie-break); shape and experience dissent** | Two of three seats preferred owned code, and Lucia's own author argues adapters were the complexity tax |
| **T4** RSC vs SPA | First paint on a phone without a fetch waterfall; tokens never in the bundle | Boundary discipline; "why isn't this interactive" debugging | Dev velocity | Yes, per-screen | **RSC shell and reads, client island for interaction; server renders data, client owns query state** | Boundary thrash is the most likely source of month-one friction |
| **T5** TMDB-only, cached, no job | One provider, one adapter, no scheduler in the skeleton | Upcoming rows can be stale between refreshes; rate limits shape the fetch | Browse lane | Yes, ~2h to add a job | **TMDB-only behind `media_cache`, TTL + stale-while-revalidate, in-process queue** | If TMDB limits force scheduled refresh on day one, on-read caching was the wrong first move |
| **T6** Admin-creates vs invite tokens | No token feature, no new threat model, no identity binding problem | One manual step per family member | You, twice a year | Yes, additive | **Admin-creates-only; `invite_tokens` shape reserved, not built** | You asked for the invite link; 2-hour single-use is genuinely convenient, just not now |
| **T7** Dark-first cinema tokens vs shadcn default | Identity from the first screen; re-skin is token-level | Every component must be checked against the tokens; no component library aesthetic for free | Everyone | Yes, but expensive late | **Dark-first token layer, 2:3 poster boxes, one variable font, vendored shadcn, allowlisted image proxy** | "Vendored shadcn" fights upstream updates; you own the drift |
| **T8** Single app vs monorepo | Three lane directories, trivial `npm run build` | A future worker means a workspace conversion | Tooling | Yes, half a day | **Single app, lanes as route groups** | Lane ownership by directory is a convention, not an enforced boundary |
| **S1** Secrets encrypted at rest | A stolen `requester.db` is not a set of live API keys | One server key to manage; a lost key bricks the settings row | Ops | No, cheap now / painful later | **Encrypt at rest now (`secret_enc` column + `ENCRYPTION_KEY`); masking and step-up re-auth in the admin lane** | If the key is committed or defaulted, encryption is theatre |
| **S2** Self-update | The first-run requirement you asked for | A privilege boundary; docker.sock in the web container is host root | Ops | Yes | **App sets an "update requested" flag; a separate host watcher performs the swap. Veto: no docker.sock in the app container** | A watcher is one more moving part for a solo dev to keep alive |
| **S3** Invite flow | — | — | — | — | **Deferred (T6). Not a skeleton item.** | It is the only row you asked for that the council declined to build now |

## 6. Options table

| Option | Shape | Cost | Risk | Reversibility | What it buys |
| --- | --- | --- | --- | --- | --- |
| **A — Next.js single process, owned sessions** (shape + experience + chair's original) | Next 16 App Router, TS, Tailwind 4, vendored shadcn, Drizzle + better-sqlite3, one container, owned session file + `sessions` table | ~200 lines of auth to own; no MFA for free | Session-adjacent bugs regress silently | Sessions: easy. Stack: hard | Smallest readable surface; full control; one deployable |
| **B — Next.js single process, Better Auth** (risk + chair's recommendation) | Identical to A, with Better Auth and its Drizzle adapter replacing the session file | A dependency, its tables, its upgrade cadence; Vercel-set direction | Governance drift; a bigger surface than credentials-only needs | Good — data stays in our DB, so dropping it later is cheap | Rotation, CSRF, rate limiting and admin user management without writing them |
| **C — React SPA + separate API** | Vite + React + Hono/Fastify, two containers | Two builds, CORS, duplicated types, a proxy hop | Divergent deploy cadences; token in the browser | Yes, expensive | Clear client/server seam if a worker or non-Node service is coming |
| **D — SvelteKit single process** | SvelteKit + shadcn-svelte + Drizzle | Smaller shadcn ecosystem; new mental model | Less third-party battle-testing for this exact shape | Hard | Equal felt speed, smaller output |
| **E — Two languages** | Next/React front end + C#/Rust/Python service | Two toolchains, two images, contract sync | Highest ongoing cost for one developer | Very hard | Only pays off for a compute-heavy job this app does not have |
| **F — Monorepo** | `apps/web` + `packages/*` | Workspace tooling, per-lane lockfiles | Premature structure | Yes, half a day | Enforced lane boundaries before there are lanes |

Rejected: **C** (no worker or second deployable exists; the seam imposes no need), **D** (the user said
shadcn, and React's is the reference implementation; kept as the fallback if Turbopack HMR fights the
SQLite driver), **E** (one developer, one process, no compute-heavy work), **F** (a convention is
enough until a second deployable exists).

## 7. Recommendation

**Adopt Option B: one Next.js 16 process (App Router) in one `bookworm-slim` `standalone` container,
TypeScript, Tailwind 4 + vendored shadcn/ui, Drizzle + `better-sqlite3` on a `/data` volume, Better Auth
on argon2id with a server-side session table, TMDB-only behind `media_cache` and an allowlisted
`/api/img/[...path]` proxy, run as non-root with a read-only rootfs.** The seam's checks stay `npm`.

Reasoning, in one pass: every seat independently converged on single process + SQLite + server rendering,
and that convergence is the finding. Option B differs from A on exactly one row, and the tie-break is
reversibility asymmetry — a library whose data lives in your own tables can be dropped for owned code
later at near-zero cost, whereas owned code that needs a library later is a password-and-session
migration done under pressure. Risk's ranking also converts the interesting subset of hardening into
tests that the seam's `npm test` can run, which is the only form of security that survives feature
growth.

**Dissent, recorded.** The shape seat and the experience seat both preferred owned session code; the
shape seat's argument is that Lucia's own author concluded database adapters were the complexity tax,
and that ~200 lines with an audited reference beats a framework for a 10-user app. It loses the
tie-break, not the argument. If Better Auth's Next.js route and the standalone image cost more than one
working day in task 1, switch to the copied single-file session reference and keep the `sessions`
table — no new council needed.

**Veto in force (unanimous, non-negotiable in the skeleton):** no code path in the web container
mounts, writes or proxies `docker.sock`. Self-update is a flag plus an external watcher, or it is not
shipped.

**Hard skeleton requirements, from the critiques, that the spec must carry:**

1. `/data` created and chowned to the runtime UID in the Dockerfile **before** `VOLUME`; first-boot smoke
   hits `/api/health`. (`SQLITE_CANTOPEN` is the expected first failure otherwise.)
2. `serverExternalPackages: ['better-sqlite3']`; sharp traced; tmpfs for `/tmp` and `.next/cache` under a
   read-only rootfs.
3. One un-bypassable auth guard covering every `(app)` and `(admin)` route, plus a test that a new route
   without the guard fails.
4. Test: `Set-Cookie` is HttpOnly, Secure, SameSite=Lax when `X-Forwarded-Proto: https` arrives;
   session rotation on login invalidates the old id; revoking a session 403s its cookie.
5. Test: `/setup` returns 404 once an admin exists, after rendering one "Setup complete" card.
6. Test: the image proxy rejects a non-TMDB URL (SSRF guard).
7. `secret_enc` column and `ENCRYPTION_KEY` decided now; masking to last 4 on display; no key ever logged.

## 8. Thread-split proposal

Lanes own **directories**, not files, and each lane owns its own schema file so no two lanes edit the
same table definition. `src/server/db/schema/index.ts` is the only shared file, and only lane 0 writes it.

| # | Lane | Write scope (non-overlapping) | Depends on | Ships |
| --- | --- | --- | --- | --- |
| 0 | **Foundation** (the skeleton) | root config, `Dockerfile`, `compose.yaml`, `src/server/{db,auth,crypto,settings}`, `src/server/db/schema/{index,users,media,requests,settings}.ts` (stubs), `src/app/(auth)/**`, `src/app/setup/**`, `src/app/(app)/layout.tsx`, `src/app/api/health`, `src/app/api/img/**`, `src/components/ui/**`, `tests/**`, `vitest.config.ts` | — | App boots in Docker, three-screen first run, checks green |
| 1 | **Browse & discovery** | `src/app/(app)/browse/**`, `src/server/metadata/**`, `src/components/poster/**`, `src/server/db/schema/media.ts` | 0 | Poster wall, search, detail page, upcoming/returning rows |
| 2 | **Requests & integrations** | `src/app/(app)/requests/**`, `src/server/arr/**`, `src/app/api/request/**`, `src/server/db/schema/requests.ts` | 0; form waits on 1's detail page | Request flow, quality/root-folder options, status chips |
| 3 | **Admin** | `src/app/(app)/admin/**`, `src/server/settings/**`, `src/server/crypto.ts`, `tests/admin/**` | 0 | Settings form, token encryption + masking, connection tests, user management |
| 4 | **Ops & self-update** | `compose.yaml` overrides, `docs/ops/**`, watcher files outside the app image | 3 | Backup, update flag + host watcher, restore runbook |

Lane 4 is deliberately outside the app container, which is the only way the self-update veto survives
contact with a feature request. Lane 3 and lane 2 both need the settings table; lane 3 owns it and lane 2
only reads through `src/server/settings` (a module boundary, not a file edit).

## 9. Decision

**Status:** decided by the user on 2026-11-18.

- [x] Adopt Option **B** as recommended (Better Auth), accepting the recorded dissent from the shape and
      experience seats.
- [ ] Adopt Option **A** instead.
- [ ] Amend.

**Decided by:** the user **on:** 2026-11-18

### Answers to the open questions

1. **T3 —** Option B, Better Auth. The dissent stands in §7 as the record of what was traded away.
2. **Self-update —** narrowed further than either seat proposed: a **watcher that only checks whether a
   newer version exists**. No in-app update action, no docker.sock, no host watcher that recreates the
   container. The user updates manually or runs Watchtower externally. This deletes the "flag + host
   watcher" half of lane 4 and keeps only the version/availability display.
3. **Invite link —** deferred, all three seats agreeing.
4. **First admin —** amended beyond all three proposals: the server generates a random setup token on
   first boot while no user exists, stores only its hash, prints it once to container stdout, and
   requires it in the setup form. The operator reads it from `docker compose logs`. No `SETUP_TOKEN` env
   var to hold, and the token dies with the first admin.
5. **TMDB credential —** the user has both a v4 read access token and a v3 API key; the setup form
   accepts either and detects which.

### Additional answers

| Question | Answer |
| --- | --- |
| Arr instances | One Radarr and one Sonarr today, but a second instance (4K) is a likely future need. Model integrations as **rows**; ship with one of each configured. |
| Reverse proxy | nginx via **Nginx Proxy Manager** today. App must trust forwarded headers generically, with docs for nginx, Nginx Proxy Manager and Caddy. |
| Backup | Yes — nightly gzipped dump plus a tested restore line in the skeleton. |
| Themes | Both light and dark are real in the skeleton; dark is the default. |