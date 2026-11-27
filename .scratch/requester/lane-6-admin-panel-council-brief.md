# Council brief — admin panel

**Date:** 2026-11-27
**Fixed point:** `main` at `4abd7cc` (clean; tests 286, build green, capture green).
**Convened because** four triggers hold: a new user-facing surface, it crosses the
auth/settings/requests seams, it is expensive to reverse once the route shape and pagination
contract ship, and several designs are credible.

## The question

How should the single `/settings` screen become an administration panel — an overview with honest
data points and graphs, paginated configuration lists, and a structure that can later accept
invite-token account creation — without inventing metrics the data cannot support and without
turning a dependency-light app into a charting client bundle?

## What the user asked for, in their words

> "I want it to read more like a real administration panel, data points, graphs, better pagination
> for various config options both required API keys and any other relevant config options. Ensure
> it's expandable so we can tackle user account creation via token links eventually (not a focus
> now, only the admin panel itself is a focus first)."

Four jobs, in priority order: read like an admin panel (overview first, then detail); real data
points and graphs from this instance; pagination that works for config surfaces; a structure that
accepts an Invitations section later without a rewrite. Invite flows are **out of scope**.

## What exists today (read these before proposing)

- `src/app/(app)/settings/page.tsx` — one server component: Keys → Accounts → Instance, one scroll.
  `requireAdmin()` at the top. `force-dynamic`. `max-w-5xl` outer, `max-w-3xl` inner.
- `src/app/(app)/settings/settings-form.tsx` — client form for TMDB / Radarr / Sonarr, masking and
  connection test. `accounts.tsx` — client account cards (create, role, ban/unban, self/last-admin
  refusals explained in place). `actions.ts` — server actions, each re-checks the admin session.
  `update-control.tsx` — "Check for updates", one press a day.
- `src/components/app-nav.tsx` — header link "Settings", admin-only; already marks `/settings/*`
  current, so sub-routes need no change there. Header is full at 375 (wordmark + Settings + account
  menu = 324 of 343 available px); a new header link is not free.
- Server seams to reuse, never duplicate: `src/server/settings/` (`listIntegrations`,
  `getTmdbCredentialSummary`, `readCheckStamp`, `checkLine`, `testIntegration`),
  `src/server/auth/users.ts` (`listUsers`, `lastAdminReason`, mutations through `getAuth().api`),
  `src/server/requests/store.ts` (`listRequestRows`, `countRequests`),
  `src/server/db/schema-status.ts`, `src/server/update/`, `src/server/env.ts`.
- Tokens: Tailwind 4 custom properties in `src/app/globals.css` only (`background`, `surface`,
  `elevated`, `border`, `foreground`, `muted`, `accent`, `success`, `danger`, `focus`, `radius`).
  Components: `Card`, `Button`, `Input`, `Label`, `Select`. **No chart library is installed.**
- Capture: `scripts/capture.mjs` enumerates every screen explicitly, at 375/900 × light/dark, and
  writes `docs/evidence/*.png` plus a tab-order report. New screens need entries and assertions.

## Data that exists, and the honest limit

| Table | Columns that make a metric |
| --- | --- |
| `request` | `mediaType`, `status` (`requested`/`downloading`/`ready`/`failed`), `lastError`, `statusCheckedAt`, `statusStale`, `requestedBy`, `createdAt`, `updatedAt` |
| `user` | `createdAt`, `updatedAt`, `role`, `banned`, `banExpires` |
| `session` | `createdAt`, `expiresAt`, `ipAddress`, `userAgent` — per-device, not per-view |
| `integration` | `type`, `label`, `baseUrl`, quality profile, root folder (one row per arr) |
| `app_setting` | check stamps and the TMDB credential marker; key/value only |

There is **no event/audit log**. Every time series is derivable only from `request.createdAt`
(and `updatedAt`). Defensible today: requests per day/week stacked movie vs TV, current status mix,
failures by `lastError`, accounts per month, active sessions (`expiresAt > now`). Not defensible
without a new append-only table: requests over time by user, time-to-ready, arr response time, a
real activity feed. Do not invent a metric from data that cannot support it.

Prior council decisions still hold (`.scratch/requester/lane-3-slice-4.md` D1–D8): no account
delete, admin-typed initial password, check stamps written only by a real test, one page (which
this council may revise), server-side invariants. Anything that changes them belongs in this
artifact.

## Constraints that cannot move

- One Next process, App Router, Tailwind 4, Drizzle + SQLite. Dependency-light: a chart library is
  a decision this council must justify, not a default.
- The `(app)` layout is the auth guard; every new route stays beneath it. No route may skip
  `requireAdmin()` (server actions re-check too), and no secret may enter a payload.
- Tokens only; no raw hex colours in components. Light and dark are both real.
- Must fit 375 without horizontal overflow; tab order must stay sane; no page may open an arr/TMDB
  socket to render a chart.
- No unbounded query: overview counts and time buckets are SQL aggregates with an explicit window,
  not `select *` in JS. `countRequests()` today loads every row and is in scope to fix.
- Existing behaviour (key masking, connection test, account invariants, update check) is preserved.
- One capture run, one code review, one security audit. Hillclimb is opt-in.
- No `.env`, no personal hostname, no `C:\Users\...` path in committed docs.

## Non-goals

Invite flows (create/redeem/expire/revoke), email delivery, password reset, account deletion,
audit/event tables, time-to-ready or per-user metrics, export/CSV, dark-mode toggle, a chart
library by default, changes to `/requests` or the shelf, infinite scroll, any new public route.

## Trade-off rows — take a position on each

**R1 — Route shape.** (a) Keep `/settings` as the overview and add `/settings/accounts`,
`/settings/integrations`, `/settings/invitations` (nav link already matches `/settings/*`; rename
the header word to "Admin" or keep "Settings"?); (b) a fresh `/admin` tree with `/settings`
redirected or kept; (c) one long page with in-page tabs and no sub-routes. Weigh: the 375 header,
deep links, capture cost, future Invitations, and whether "Settings" undersells an admin panel.

**R2 — Chart implementation.** (a) Hand-rolled inline SVG/CSS from tokens, server-rendered, zero
client JS; (b) `recharts` (client bundle, tooltips/legends, default look must be re-skinned);
(c) CSS-only stacked bars (divs) + numeric captions, no SVG. Weigh: the app's dependency-light
posture, theme correctness, accessibility (text alternative for every chart), interaction value,
and maintenance.

**R3 — What the overview charts, and over what window.** Choose at most two visualisations and one
window. Candidates: requests per week for 8/12 weeks stacked movie vs TV; current status mix as one
stacked bar; failures by `lastError`; accounts created per month; active sessions. Weigh: a young
instance has mostly empty buckets (honest but ugly), a 12-week chart at 375, and whether a status
mix duplicates four KPI tiles. State the empty state and the "no event log" footnote.

**R4 — Pagination model and scope.** (a) SQL `LIMIT/OFFSET` + `COUNT`, `?page=` in the URL, one
shared server-rendered control; (b) client-side paging of already-loaded rows; (c) cursor/"Load
more". Decide which lists paginate now (accounts? recent requests? integrations?) and the default
page size. Weigh: accounts are few today but the contract is expensive to change later; oversized
pages at 375; deep-linkability; the "no unbounded query" rule; and whether `/requests` is in scope.

**R5 — The Invitations seam.** (a) A visible empty `/settings/invitations` section, designed empty
state, no table and no service; (b) same plus a reserved `invite_tokens` migration (hash only,
single use, expiry, attempt counter — `bootstrap` precedent); (c) split the Accounts page into
"Add an account" and a reserved "Invite by link" affordance, no route. Weigh: reserving a shape
before the flow is decided, a dead table and migration, and how much future design the empty state
should reveal.

**R6 — The overview's first read.** Pick the two or three numbers that make the panel feel alive
(e.g. requests this week / ready to watch / failed needing attention; accounts; active sessions),
and decide whether instance health (integrations configured and last check, schema, update) is a
status strip above them or a separate section. Weigh: eight equal cards are noise; the panel must
answer "is this healthy, what was asked for, who can get in, what is configured" at a glance.

## Evidence that would settle it

- One option per row, with the accepted cost named and the reversible parts identified.
- A data contract: each number and each chart names its SQL source and window; no metric without
  a column that supports it.
- A pagination contract: param names, defaults, bounds, empty and out-of-range behaviour, and the
  exact lists it applies to.
- The Invitations decision states plainly what ships (a section? a table? neither?) and what is
  deferred.
- The experience thesis in observable terms for `perception` at 8: the three-second read, the
  first-run path, copy voice, one moment that should feel good, the friction to avoid.
- The risk seat can state: the panel adds no unguarded route, no secret in a payload, no
  unbounded query, no arr/TMDB call on render, and no metric that leaks per-user activity.

## Seat brief

Each seat returns **at most 400 words**: its own proposal (not a menu), why, cost, the risk it
accepts, and what would change its mind. The experience seat also drafts the experience thesis in
observable terms for `perception` at 8. No seat scores an artifact — none exists yet. No code, no
implementation plan, no edits.