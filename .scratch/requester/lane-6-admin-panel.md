# Lane 6 — the admin panel

**Date:** 2026-11-27
**Council:** [lane-6-admin-panel-council.md](./lane-6-admin-panel-council.md) — Option A, every
recommended row, decided by the user on 2026-11-27.
**Fixed point:** `main` at `4abd7cc` (tests 286, build green, capture green).

## 1. Goal

Turn the single `/settings` form into an administration panel that answers four questions at a
glance, in this order:

1. **Is this instance healthy?** What is configured, what the last real check said, whether the
   schema is current.
2. **What has been asked for?** Real counts and one honest time series from `request` rows.
3. **Who can get in?** Accounts, admins, and whether any request needs attention.
4. **What is configured?** The keys and addresses, each on its own page.

Plus two structural jobs: SQL-level pagination for config lists, and a visible but empty
Invitations seam that adds no flow.

Everything is server-rendered. No chart dependency, no client chart code, no new egress, no schema
change.

## 2. Decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | **`/settings` tree**: Overview at `/settings`; `/settings/integrations`, `/settings/accounts`, `/settings/invitations` | The header already matches `/settings/*`; one auth guard; deep links; no redirect. |
| D2 | **Header says "Admin"; Overview H1 says "Administration"** | Shorter at 375; the two words change together so they agree. The URL stays `/settings`. |
| D3 | **Hand-rolled server SVG; no dependency** | Both themes from tokens, zero client JS, no re-skin, no supply chain. Captions are the accessible content. |
| D4 | **8-week movie/TV stacked bars + a four-segment status rule** | The only defensible time series; 8 columns read at 375; a status chart would repeat the numbers. |
| D5 | **SQL `LIMIT/OFFSET` + `COUNT`, `?page=`, accounts 10/page** | Bounded queries, deep links, one control reused by Invitations later. |
| D6 | **Recent requests are a 5-row preview** linking to `/requests` | Paging the preview would duplicate `/requests`, which is out of scope. |
| D7 | **Invitations: empty route, no table, no migration, no flow** | The route is the seam; the token shape is decided when the flow is. |
| D8 | **No new migration** | Every number comes from existing columns; `EXPECTED_MIGRATION_COUNT` stays put. |

Prior council decisions still hold (lane 3 slice 4, D1–D8): no account delete, admin-typed first
password, stamps written only by a real test, server-side invariants. The one-page decision is
superseded by D1.

## 3. Screen map and copy

All four pages are server components under `(app)`, so the layout authenticates. **Each page calls
`requireAdmin()` itself** — the layout authenticates, it does not authorize. All are
`dynamic = "force-dynamic"`.

Shared header block on every page:

```
h1 (page title)
p  (one sentence)
<AdminSectionNav current="overview|integrations|accounts|invitations" />
```

`AdminSectionNav` is a server component: four links, `aria-current="page"` on the current one,
one row at 375 and 900. Labels: **Overview · Integrations · Accounts · Invites**. Active:
`border-b-2 border-accent text-foreground`; inactive: `text-muted hover:text-foreground`. No
wrap, no horizontal scroll; capture asserts no overflow.

### 3.1 Overview — `/settings`

- **H1:** Administration.
- **Intro:** "This instance at a glance. Counts come from the request records and the account
  list; the app keeps no event log."
- **Health strip** (a bordered `surface` block, not a card wall):
  - A verdict line, computed from configuration, check stamps and schema:
    - `Needs attention — Radarr's last check failed.` (danger tone; link to Integrations)
    - `Needs attention — the database schema is behind. Run npm run db:migrate and restart.`
    - `Not configured yet — Radarr and Sonarr aren't set up.` (muted; link to Integrations)
    - `Configured — Sonarr hasn't been tested yet.` (muted)
    - `Healthy — both apps configured and last checks passed.` (success tone)
  - A facts line, joined with `·`: `TMDB configured` / `TMDB not configured`; for each configured
    arr, `checkLine(stamp, configured, now)` — **past tense only**: `Last check passed · v5.2.6 ·
    2 hours ago`, `Not tested yet`, `Last check failed · 1 hour ago`; if not configured,
    `Radarr not configured`. Then `Schema current (N of N)` or `Schema behind (N of N)`.
  - **Never** "Connected", never a live-status claim. The stamp is a memory of a test, not a
    heartbeat.
  - A link `Open integrations` at the end.
- **Requests section** (`h2 Requests`):
  - **Three numbers** in a 3-column row at every width:
    - `Asked this week` — rows with `created_at >= now - 7 days`.
    - `Ready to watch` — `status = 'ready'`.
    - `Needs attention` — `status = 'failed'`; the number is `text-danger` when non-zero, and the
      whole stat links to `#attention`.
    - Each stat carries `data-stat="week|ready|failed"` and `data-value` for capture.
  - **Status rule**, directly beneath: one 10px-high track split into four segments
    (`requested` muted/40, `downloading` accent, `ready` success, `failed` danger), widths from
    the counts. Visible legend beside/below it: `On its way 2 · Downloading 1 · Ready 4 · Failed 1`.
    The bar is `aria-hidden`; the legend is the accessible content. `data-status-rule` carries the
    total. If total is 0: a full muted track and `No requests yet.`
  - **Attention block** (only when `failed > 0`), `id="attention"`, `h3 Needs attention`: up to 3
    failed requests, newest first. Each row: title (link to its title page), `asked by X · 2 days
    ago`, and the failure sentence from `failureSentence(lastError, integrationFor(mediaType),
    { isAdmin: true })`. If more than 3: `and N more on Requests` linking to `/requests`.
  - **The chart** (`h3 Requests per week` or an `aria-label` on the figure):
    - 8 weekly buckets, current week last, Monday-aligned in UTC.
    - Stacked bars: films `accent`, series `muted` (a token-only pair), baseline in `border`.
    - Week labels under the plot (`6 Oct`), all 8, `text-[0.625rem]` at 375.
    - Caption: `34 requests over 8 weeks · 21 films, 13 series`.
    - Footnote: `Counted from the day each request was first recorded. This instance keeps no
      event log.`
    - Empty (all 8 weeks zero): a designed block, `No requests in the last 8 weeks.` If the
      instance has older rows, add `N older requests are in the history.` If the table is empty,
      `No requests yet. The chart fills in as people ask.` + a `Browse titles` link.
    - `data-chart` with `data-weeks="8"` and `data-total`.
- **Recent requests** (`h2 Recent requests`): 5 rows, newest first. Each: title (link), status
  word (`requestLabel`), `asked by X · 2 days ago`. A `See all requests` link to `/requests`.
  Empty: `Nothing asked for yet.` + link to Browse.
- **Accounts** (`h2 Accounts` or a quiet line): `3 accounts · 1 admin` + `Manage accounts` link to
  `/settings/accounts`. If any account is banned, add `· 1 banned`.
- **Instance** (`h2 Instance`, `id="instance"`): Version, Database, Schema (as today), and the
  Update line with `UpdateControl` when allowed. `resolveUpdate` is called once and shared with
  the health strip's schema fact; it may fetch at most once per 24 h, exactly as today.
- Closing `Back to the shelf` link.

### 3.2 Integrations — `/settings/integrations`

- **H1:** Integrations.
- **Intro:** "What the shelf reads from and where requests are sent. Keys are encrypted before
  they are stored; only the last four characters are shown back."
- The existing `SettingsForm` (TMDB, Radarr, Sonarr) unchanged in behaviour: masking, save, test,
  stamps, busy labels.
- No update control here (it stays on the Overview's Instance block).
- Saving a key revalidates `/settings` (health strip), `/settings/integrations` and `/`.

### 3.3 Accounts — `/settings/accounts`

- **H1:** Accounts.
- **Intro:** "Everyone who can sign in. New accounts are created here; there is no public
  sign-up."
- **Header line:** `12 accounts · 2 admins · 3 active sessions`, where active sessions are
  `session.expires_at > now`. No IP, no user agent, no per-device breakdown. Plus an
  `Add an account` link to `#add-account`.
- **Roster:** the existing `AccountCard` stack, 10 per page, order unchanged (oldest first).
  Self and last-admin rules stay server-side. The page computes `protectedReason` with
  `lastAdminReasonFromCount(row, activeAdmins)` so the sentence cannot disagree with the mutation.
- **Pagination:** below the roster, the shared control: `Showing 1–10 of 12 accounts` +
  Previous / `Page 1 of 2` / Next. With one page, the count line renders and the arrows are
  absent. At 375 the control wraps without overflow.
- **Add form:** the existing `AddAccount` card at the bottom, `id="add-account"`, unchanged.
- `?page=` is the only param.

### 3.4 Invitations — `/settings/invitations`

- **H1:** Invitations.
- **Intro:** "Invite links aren't built yet. Today an admin creates the account and sets its first
  password."
- A dashed empty block:
  - `No invitations.`
  - `When invite links ship, they will be created and revoked here. This build stores no
    invitation tokens and no link can be created.`
  - A `Add an account instead` button/link to `/settings/accounts`.
- No form, no table, no token, no route beyond the page. The page states today's rule; it does not
  promise a date.

## 4. Data contract

New module `src/server/admin/overview.ts`, typed aggregates only. No screen imports Drizzle
directly.

```ts
export type StatusCounts = { requested: number; downloading: number; ready: number; failed: number };
export type WeekBucket = { start: number; movie: number; tv: number }; // epoch ms, Monday 00:00 UTC
export type AdminRequestItem = {
  id: string; mediaType: "movie" | "tv"; tmdbId: number; title: string | null;
  status: RequestStatus; requestedBy: string | null; createdAt: Date;
  lastError: RequestFailure | null;
};
export type Overview = {
  total: number;
  thisWeek: number;
  statuses: StatusCounts;
  weeks: WeekBucket[];               // always 8, oldest first, zeros included
  accounts: { total: number; admins: number; banned: number };
  activeSessions: number;
};
export function readOverview(now?: number): Overview;
export function listRecentRequests(limit?: number, now?: number): AdminRequestItem[];
export function listFailedRequests(limit?: number, now?: number): AdminRequestItem[];
```

SQL sources and windows:

| Value | Source | Window / bound |
| --- | --- | --- |
| `total` | `count(*) from request` | none; one aggregate row |
| `thisWeek` | `count(*) from request where created_at >= ?` | now − 7 days |
| `statuses` | `select status, count(*) from request group by status` | none; four rows |
| `weeks` | `select bucket, media_type, count(*) from request where created_at >= ? group by bucket, media_type` | 8 buckets; `bucket = floor((created_at − window_start) / 604800)`; `window_start` = Monday 00:00 UTC of the week 7 weeks ago; ≤ 16 rows |
| `accounts.total/banned` | `count(*) from user` / `where banned = 1` | one aggregate row |
| `accounts.admins` | `count(*) from user where role = 'admin' and banned = 0` | one aggregate row |
| `activeSessions` | `count(*) from session where expires_at > ?` | now |
| recent / failed lists | `select ... from request [where status = ?] order by created_at desc limit ?` | limit 5 / 3, never unbounded |

- Timestamps are integer seconds (`mode: "timestamp"`); the bucket arithmetic runs in SQL
  against the stored seconds, and `window_start` is passed as a `Date` for the `where`.
- No aggregate groups by `requestedBy`, `session.ipAddress` or `session.userAgent`.
- No `SELECT *` into JS for a count. `countRequests()` is rewritten to `count(*)`; it currently
  loads every row.
- The `lastError` column is an enum id, not a body or URL, but the overview **never charts it**;
  it is rendered only through `failureSentence`, and only for the ≤3 attention rows.

`src/server/admin/page.ts`:

```ts
export type PageState = {
  page: number; pageCount: number; pageSize: number; total: number;
  offset: number; from: number; to: number;
};
export function parsePage(raw: string | string[] | undefined, total: number, pageSize: number): PageState;
```

- `raw` is the first value if an array; `Number.parseInt`; anything not a positive integer → 1.
- `pageSize` is clamped to 1..100 (callers pass 10).
- `pageCount = total === 0 ? 1 : ceil(total / pageSize)`.
- `page = min(requested, pageCount)`; no error, no empty page for `?page=999`.
- `from = total === 0 ? 0 : offset + 1`; `to = min(offset + pageSize, total)`.

## 5. Pagination contract

- Param: `?page=N`. No `pageSize` in the URL; the size is a server constant (10 for accounts).
- Out of range: `< 1`, garbage → page 1; `> pageCount` → last page.
- Empty list: page 1 of 1, `Showing 0–0 of 0 accounts` — the roster's own empty state still
  renders (there is always at least the first admin in practice, but the branch exists).
- Links are ordinary anchors (server render), so the back button and a copied URL work.
- One component: `src/components/ui/pagination.tsx`:
  ```tsx
  <Pagination label="accounts" page={...} pageCount={...} from={...} to={...} total={...}
              hrefFor={(page) => `/settings/accounts?page=${page}`} />
  ```
  `hrefFor` is a function passed between server components, so it never crosses a client
  boundary. `nav aria-label="Accounts pages"`, `rel="prev"/"next"`, disabled arrows are spans with
  `aria-disabled`, not dead links.

## 6. Seam changes

`src/server/auth/users.ts`

- `listUsers()` stays (tests and any caller that needs all rows).
- Add `listUsersPage({ limit, offset }): UserSummary[]` — `limit`/`offset` through Drizzle,
  `order by createdAt asc`.
- Add `countActiveAdmins(): number` — SQL, `role = 'admin' and banned = 0`.
- Add `lastAdminReasonFromCount(target, activeAdmins): string | null`; `lastAdminReason` delegates
  to it so the sentence has one owner.
- No mutation changes.

`src/server/requests/store.ts`

- `countRequests()` → `count(*)`.
- Add `listRequestRowsPage({ limit, offset, status? })` and `countRequestRows(status?)`.
- `listRequestRows()` stays for `/requests` (that surface is out of scope).

`src/app/(app)/settings/actions.ts`

- Every action keeps its own admin re-check.
- Revalidation becomes `revalidatePath("/settings", "layout")` after account/key/update changes,
  plus `revalidatePath("/")` where the shelf reads the changed data. One call replaces the
  per-page calls.

## 7. File-by-file

| File | Change |
| --- | --- |
| `src/server/admin/overview.ts` | **new** — aggregates + bounded listers |
| `src/server/admin/page.ts` | **new** — `parsePage` |
| `src/components/ui/pagination.tsx` | **new** — shared server control |
| `src/components/admin/section-nav.tsx` | **new** — four links, active state |
| `src/components/admin/stat.tsx` | **new** — one number + label (optional, can live in the page) |
| `src/components/admin/weekly-chart.tsx` | **new** — server SVG, caption, empty state |
| `src/components/admin/status-rule.tsx` | **new** — four segments + legend |
| `src/components/admin/health-strip.tsx` | **new** — verdict + facts, past tense |
| `src/app/(app)/settings/page.tsx` | Overview: health, numbers, rule, attention, chart, recent, accounts line, instance |
| `src/app/(app)/settings/integrations/page.tsx` | **new** — the existing keys form |
| `src/app/(app)/settings/accounts/page.tsx` | **new** — paginated roster + add form |
| `src/app/(app)/settings/accounts/accounts.tsx` | moved from `settings/accounts.tsx`; same cards |
| `src/app/(app)/settings/invitations/page.tsx` | **new** — empty seam |
| `src/app/(app)/settings/settings-form.tsx` | unchanged, imported by the Integrations page |
| `src/app/(app)/settings/update-control.tsx` | unchanged, used by the Overview instance block |
| `src/app/(app)/settings/actions.ts` | revalidate layout; imports follow the move |
| `src/components/app-nav.tsx` | label "Admin"; comment updated |
| `src/server/auth/users.ts` | page lister, active-admin count, reason from count |
| `src/server/requests/store.ts` | SQL count + paged lister |
| `src/app/(app)/layout.tsx` | comment: "Settings" → "Admin" |
| `tests/admin-overview.test.ts` | **new** — aggregates, buckets, bounds |
| `tests/admin-accounts.test.ts` | **new** — `listUsersPage`, counts, reason |
| `tests/request-copy.test.ts` | copy follows the sweep |
| `scripts/capture.mjs` | new routes, matrices, pagination, invitations, populated chart |
| `docs/notes/capture-harness.md` | new shots and assertions |
| `docs/evidence/**` | regenerated; new admin shots |
| `docs/adr/0004-admin-panel.md` | **new** — route/pagination/chart decisions (short) |

Copy sweep (required by D2, not a feature change): sentences that mean *this* surface point at the
new vocabulary — "Connect TMDB in Integrations", "Add Radarr or Sonarr in Integrations", "Check the
key in Integrations". Leave the arr's own `Radarr → Settings → General` untouched. Files:
`src/app/(app)/page.tsx`, `browse/page.tsx`, `browse/search-results.tsx`, the title/season/episode
pages, `requests/page.tsx`, `requests/setup-form.tsx`, `requests/actions.ts`,
`components/poster/poster-rail.tsx`, `lib/request-copy.ts`, `server/settings/tmdb.ts` (log line),
and `tests/request-copy.test.ts`.

No change to `src/server/arr/**` logic, the request route, the proxy, the shelf's data, search, or
the schema.

## 8. Evidence

**Unit**

- `readOverview` with a seeded set: total, this-week boundary (a row at now − 7d ± 1s), four status
  counts, eight buckets including zero weeks, movie/TV split, Monday alignment in UTC, rows older
  than the window excluded, a future-dated row not crashing the bucket index.
- `readOverview` with an empty request table: total 0, all buckets zero, accounts still counted.
- `parsePage`: empty, 23 rows at 10, page 0, negative, `abc`, 999, `pageSize` bounds.
- `listRequestRowsPage`: 23 seeded rows → 10/10/3, status filter, no overlap.
- `countRequests` returns the SQL count after seeding.
- `listUsersPage`: 23 users → 10/10/3, oldest-first; `countActiveAdmins` ignores banned admins.
- `lastAdminReasonFromCount`: one active admin → the message; two → null; banned → null; user →
  null.
- A unit test asserts the overview's SQL never groups by `requestedBy` — read the generated query
  or assert the shape has no per-user field (the code review is the stronger check).

**Capture**

- Overview before requests are seeded: the empty chart state, `No requests yet.`, three zero
  stats, no attention block. Matrix `settings-{375,900}-{light,dark}.png` (existing names).
- Overview after the 5-row request seed: `data-chart` with 8 weeks, a non-zero `data-total`, the
  caption, the status legend, and `Needs attention` with the failed row. New shots
  `settings-overview-populated-375-dark.png` and `-900-light.png`.
- Health strip: before keys are saved, it says "Not configured"; after the Radarr/Sonarr saves and
  a failed test, it says "Needs attention" or "Last check failed" — never "Connected". Assert the
  word "Connected" is absent from the overview.
- Integrations: the existing encryption-promise, empty-key, busy-button and failed-test
  assertions move to `/settings/integrations`. Matrix
  `settings-integrations-{375,900}-{light,dark}.png`; keep `settings-test-375-dark.png`.
- Accounts: create Dana, assert the count line `Showing 1–2 of 2 accounts`; then create 9 more
  accounts through the real form (unique emails) and assert page 1 shows 10 cards, `Showing 1–10
  of 11 accounts`, a Next link; page 2 shows 1 card and a Previous link. Shots:
  `settings-accounts-{375,900}-{light,dark}.png`, `settings-accounts-page2-375-dark.png`.
- Invitations: heading, "aren't built yet", "No invitations.", no form, one link to Accounts.
  Matrix `settings-invitations-{375,900}-{light,dark}.png`.
- Keyboard: Overview, Integrations, Accounts (page 2, to keep the pass short) and Invitations each
  record stops with rings; the integrations pass reaches `radarr` and `sonarr`; the accounts pass
  reaches `Add account` and `Save role`; the overview pass reaches `Check now`.
- No horizontal overflow on any captured screen at 375/900 × light/dark.
- No secret in any admin page's HTML: `settings.test.ts` already covers the seam; capture asserts
  the masked value only, as today.

**Checks:** `npm test`, `npm run build`, `npm run typecheck`,
`node .opencode/tools/base.mjs check .`, `docker compose config --quiet`. Capture is the visual
gate. Hillclimb is opt-in; if the user asks, `perception` at 8 against the council thesis.

## 9. Risks, and what would refute them

| Risk | Refutation |
| --- | --- |
| A sub-route renders without `requireAdmin()` | Every page calls it; a test or review enumerates the four pages; the layout is not a substitute |
| A page query loads a whole table into JS | `readOverview` uses aggregates and bounded lists; unit tests seed more than one page and the SQL has `LIMIT`; code review |
| `?page=` reaches SQL unvalidated | `parsePage` returns integers and clamped bounds; a test covers garbage/negative/999 |
| A young instance looks broken | The empty states are designed and captured before requests exist; zero weeks draw a baseline, not a peak |
| The chart repeats the numbers | The status rule is the legend for the numbers; the weekly chart is the only time series |
| "Healthy" claims a live status | Copy is past tense from stamps; the word "Connected" is asserted absent |
| The 375 section nav wraps or clips | Four short labels, one row, capture overflow assertion at both widths |
| Pagination breaks the last-admin rule | `listUsersPage` only pages the render; `lastAdminReasonFromCount` reads the real active-admin count, and the mutation still re-checks inside the serialized queue |
| Invitations reserves a shape nobody validated | No table, no migration, no service; the page is copy and a link |

## 10. Out of scope

Invite flows, token table, email, password reset, account delete/edit, audit/event tables,
time-to-ready or per-user metrics, export, `/requests` pagination, chart interaction, a chart
dependency, a new migration, a theme toggle, changes to the request path, search or the shelf's
data.

## 11. Done when

`/settings` reads as an administration panel: health first, three real numbers, an 8-week honest
chart, a status rule, an attention list when needed, recent requests and instance facts. Keys live
on `/settings/integrations`, accounts on `/settings/accounts` with SQL paging at 10 and one shared
control, and `/settings/invitations` is a designed empty seam. Every page is admin-guarded; no
query is unbounded; no secret is in a payload; no chart claims more than the data supports.
`npm test`, `npm run build`, `npm run typecheck`, the base check and one `npm run capture` are
green; `/code-review` is clean; the security lens has run on the change; evidence is regenerated
at 375/900 × light/dark.

## 12. As built

Shipped as the council decided: Option A routes, SQL paging, a server SVG chart and an empty
invitation seam. No schema change; `EXPECTED_MIGRATION_COUNT` is still four.

**Checks, run on the final tree (2026-11-27):**

| Check | Result |
| --- | --- |
| `npm test` | 29 files, 309 tests passed |
| `npm run typecheck` | clean |
| `npm run build` | green; `/settings`, `/settings/integrations`, `/settings/accounts`, `/settings/invitations` all `ƒ` |
| `node .opencode/tools/base.mjs check .` | clean: 61 files |
| `docker compose config --quiet` | exit 0 |
| `node scripts/capture.mjs` (`CAPTURE_PORT=3110`) | **322/322 assertions**; four routes at 375/900 × light/dark, four keyboard passes |

Evidence is regenerated under `docs/evidence/` (`settings-*`, populated overview, accounts page 2,
invitations) and `docs/evidence/capture.md` / `keyboard.md`. The README's stale one-page Settings
screenshot is replaced by `docs/screenshots/admin-light.webp`.

**Deviations from the written spec, and why:**

1. **The chart's empty heading is always `No requests in the last 8 weeks.`** The spec asked
   `No requests yet.` when the table was empty, but the status rule directly above now says exactly
   that (the spec also asked for it there), and two identical sentences 20px apart read as a render
   bug at 375. The sub-line and `Browse titles` link still cover the truly-empty case.
2. **The not-configured verdict names TMDB too** — `Not configured yet — TMDB, Radarr and Sonarr
   aren't set up.` The spec named only the arrs, but a missing TMDB key empties the shelf, so it is
   not a lesser omission.
3. **Rows dated in the future are excluded from the week buckets and from `Asked this week`**, but
   remain in `total`. Clamping them into the current week inflated the chart with a request nobody
   had made yet. Because that arithmetic decides `thisWeek` too, the older-rows sentence became
   `N requests on record outside this window.` rather than the spec's "older than 8 weeks".
4. **The verdict moved to `src/server/admin/health.ts`.** The spec put it in the route; branch tests
   (`tests/admin-health.test.ts`) pin the precedence — failed check, then stale schema, then missing
   key, then untested, then healthy — and the `Connected` ban.
5. **Small additions:** section subtitles, a Films/Series legend and per-bar `<title>` text (the SVG
   is `aria-hidden`; the caption still carries every fact), an `h2 Roster` on Accounts, and the
   invitation CTA naming itself (`Add an account instead`). None adds data or a mutation.
6. `listRecentRequests` / `listFailedRequests` take a `limit` only; the page owns `now` and passes
   it to the relative labels, so the listers cannot disagree about the clock.

**Review findings applied:** h1 for every new page calls `requireAdmin()` itself; `?page=` clamping
and `LIMIT/OFFSET` verified hostile-input-safe; no credential in any payload; last-admin reasoning
computed from a whole-table count. Two low/INFO audit findings: `.scratch/**/*.diff` is now ignored
so a blanket `git add` cannot sweep diff dumps; `env.databasePath` on the Instance block is
pre-existing and unchanged. Standards review fixes: one `plural` in `lib/format.ts`, one
`untitledLabel` and one `INTEGRATIONS_HINT` in `lib/request-copy.ts` (five browse pages now share
it), `DEFAULT_PAGE_SIZE` used at the call site, `AccountCounts` reused, `countAccounts` delegating
its admin count to `countActiveAdmins`, and the chart's slot/label count following `weeks.length`
instead of a third hardcoded eight. The bucket arithmetic stays in SQL: it divides by 1,000 because
drizzle stores seconds, and a comment records that so the next reader does not "fix" it.