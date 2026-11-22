# Council brief — lane 3, slice 4: the settings admin panel

**Date:** 2026-11-19
**Fixed point:** `main` at `843e580` (slice 3 closed; this note commit is docs-only).
**Convened because** four triggers hold: a new user-facing surface, it crosses the auth/user
seam, it is expensive to reverse once accounts exist, and more than one design is credible.

## The question

What should lane 3 slice 4 ship so the admin panel is *done* — users, connection-test depth,
and settings depth — without reopening lane 2 or duplicating `/requests`?

## What exists today (read these before proposing)

- `src/app/(app)/settings/page.tsx` — admin-only page, three cards: TMDB key, Radarr, Sonarr.
- `src/app/(app)/settings/settings-form.tsx` — each arr card has **Save** and **Test
  connection**; test submits the form's current URL/key, or the stored key when the field is
  blank. `src/server/settings/arr.ts` already returns plain-language results (rejected key,
  wrong port, unreachable, timeout in 5 s, version on success).
- `src/server/settings/{integrations,tmdb,store}.ts` — rows in `integration`, non-secrets in
  `app_setting`; encrypted `secret_enc`; summaries masked to last 4. `app_setting` is
  key/value so a new setting is not a migration.
- `src/server/auth/` — Better Auth 1.7 with the `admin` plugin already configured
  (`defaultRole: "user"`, `adminRoles: ["admin"]`); schema carries `role`, `banned`,
  `banReason`, `banExpires`, and sessions carry `impersonatedBy`. `emailAndPassword` enabled,
  **sign-up disabled**. `getAuth().api` exposes the plugin's server-side user endpoints.
  `requireAdmin()` is the guard; the dev auto sign-in signs in `dev@requester.local`.
- `/setup` copy promises: "accounts are created from the admin panel".
- `/requests` (lane 2, closed at 8/10) already owns **quality profile + root folder** selection
  per integration (`src/app/(app)/requests/setup-form.tsx`, `src/server/arr/defaults.ts`).
  It is shown when defaults are unset. Do not reopen it.
- The header shows Settings only to admins (`src/components/app-layout` / `app-nav.tsx`).
- Capture already asserts: the encryption promise appears once, a failed connection test
  answers in plain language and never echoes the key, the settings tab order reaches both
  integrations, and `settings-{375,900}-{light,dark}.png` exist.

## Constraints that cannot move

- One Next process, standalone build, App Router, Tailwind 4 + vendored UI primitives,
  Drizzle + SQLite. **No new dependency.**
- Every settings server action re-checks admin itself; the page guard does not cover it.
- No secret ever leaves the server except a last-4 mask; no key in a log line or an error.
- No public signup, no invites (deferred by the foundation council), no email, no MFA/SSO.
- One `npm run capture`, one `perception` gate at 8, one code review.
- Dev view stays on `:3001`; capture owns `:3100`.

## Non-goals

Invite tokens; email delivery or password-reset mail; MFA/SSO; impersonation UI; per-user
preferences or quotas; multi-tenant; per-request overrides; any change to browse, title,
season, request path or the arr add flow; background jobs; a new dependency; a second settings
route tree unless the council argues it earns its keep.

## Trade-off rows — take a position on each

**R1 — User management scope.** (a) read-only list; (b) list + create account with a
temporary password + change role + ban/unban; (c) b) plus delete account and force password
change. What is the minimum that honours the `/setup` sentence without inventing an account
lifecycle nobody asked for? Name the last-admin / self-lockout rule.

**R2 — Connection tests.** (a) keep the current per-card paste-and-test; (b) one-click test of
the *saved* credential per integration, reporting version and a relative "last checked"
line without re-entering the key; (c) one "Test everything" control plus per-card results.
Weigh: fewer keystrokes versus a state to keep true versus an extra round trip on page load.

**R3 — What "settings depth" means.** Candidates: (a) nothing beyond R1/R2; (b) an editable
connection timeout + TMDB cache TTL in `app_setting`; (c) a read-only "about this instance"
block (version, database path class, migration count, next-run facts); (d) a danger zone
(clear the metadata cache). Pick at most two and say why the others do not earn their keep.

**R4 — User-admin safety.** Must the panel prevent: demoting or banning the last admin,
an admin banning/demoting themselves, deleting the account whose session is in use? What
must happen to a banned user's live sessions? Is a re-auth step required before destructive
user actions, or is the admin role enough at family scale?

**R5 — Information architecture.** One `/settings` page with sections (Keys, Users, Instance)
versus `/settings` + `/settings/users` + maybe `/settings/instance`. Consider the 375 header,
the existing tab order evidence, and that the panel is used twice a year.

## Evidence that would settle it

- The user picks one option per row and names the accepted cost.
- The chosen surface is photographable in four shots and assertable in one capture run.
- A security audit can state: no route or action is reachable without an admin session, no
  user can escalate their own role, no secret appears in a response or log.

## Seat brief

Each seat returns **at most 400 words**: its own proposal (not a menu), why, cost, the risk it
accepts, and what would change its mind. The experience seat also drafts the experience thesis
in observable terms for `perception` at 8. No seat scores an artifact — none exists yet. No
code, no implementation plan. Read the files above; do not edit anything.