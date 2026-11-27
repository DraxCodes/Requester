# ADR 0004 — The admin panel: routes, data, pagination, and the invitation seam

**Status:** accepted
**Date:** 2026-11-27
**Council:** `.scratch/requester/lane-6-admin-panel-council.md` (Option A, all recommended rows)
**Spec:** `.scratch/requester/lane-6-admin-panel.md`

## Context

`/settings` was one page holding three unrelated jobs: a credential form, an account roster, and
instance facts. It had no answer to "is this instance healthy" or "what has been asked" — the only
numbers a person could see were the account cards. Every list read the whole table into JS, and the
header's "Settings" label described a form rather than an area.

The council was asked whether to reshape the route, chart the requests, page the lists, and reserve an
invitation route. The user accepted Option A and every recommended row.

## Decision

1. **Keep the `/settings` tree; add sections beneath it.** Overview at `/settings`, then
   `/settings/integrations`, `/settings/accounts`, `/settings/invitations`. The header link already
   matched `/settings/*`, the `(app)` layout already guards the subtree, and deep links keep working.
   No redirect, no new top-level route. The header label is **Admin**; the overview H1 is
   **Administration**.
2. **The overview is a server-rendered read of SQL aggregates.** Three numbers (asked this week,
   ready, needs attention), a four-segment status rule, one 8-week film/series chart, an attention
   list only when a row failed, a five-row recent preview, account totals, and instance facts. No
   table is loaded to count it; every list is bounded.
3. **The chart is hand-rolled SVG, not a dependency.** It draws `request.created_at` in Monday-aligned
   UTC weeks. That is the only defensible time series: there is no event log, so per-user activity,
   time-to-ready or arr response time would be invented. The caption states the counts and says the
   instance keeps no event log.
4. **Config lists page in SQL.** `?page=N` is parsed, clamped to `[1, pageCount]`, and turned into
   `LIMIT/OFFSET`; accounts are ten per page. One `Pagination` server component is shared so the
   invitation list can use it when it exists. Out-of-range input is the last page, never an empty
   page.
5. **Invitations is a route and copy, not a flow.** No table, no migration, no token service. The page
   states today's rule — an admin creates the account and sets its first password — and adds nothing
   that would have to be migrated away.
6. **Health is past tense.** The strip reads configuration, the stored check stamps and the schema.
   It says "last check passed · 2 hours ago" and "not tested yet"; it never says "Connected", because
   a stamp is a memory of a test, not a heartbeat.
7. **No schema change.** Every value comes from existing columns; `EXPECTED_MIGRATION_COUNT` stays at
   four.

## Consequences

- A page that needs a count has one place to get it (`src/server/admin/overview.ts`), and a screen
  never imports Drizzle.
- The account page's last-admin sentence is computed from `countActiveAdmins()`, not from the visible
  page, so paging cannot weaken the rule. The mutation still re-checks inside its serialized queue.
- The invitation flow can be added later behind `/settings/invitations` without moving a route or
  changing the section nav.
- The chart cannot say anything the database cannot prove. A young instance shows zero weeks as a
  baseline and a designed empty block rather than a broken-looking peak.
- The panel is four `force-dynamic` routes; each calls `requireAdmin()` itself. The layout
  authenticates, it does not authorize.

## Alternatives

- **New top-level `/admin` route.** A second shell and a second header link for no new capability;
  the existing `/settings/*` middleware and deep links would have to move or redirect. Rejected.
- **A chart library (Recharts or a small canvas helper).** One 8-bar series does not justify a
  client bundle, hydration, or a library's idea of an empty state. Server SVG costs nothing and is
  in the first paint. Rejected.
- **Pagination in the browser (load all users, slice).** The list is the surface an instance grows
  into; a client slice breaks at the first hundred accounts and downloads every row to do it.
  Rejected in favour of `LIMIT/OFFSET`.
- **An invitations table and token service now.** It would be a migration and a half-built flow
  with no sender, no email transport, and no expiry policy decided. The route and its copy reserve
  the seam; the flow can arrive without moving a route. Deferred.
- **Per-user or per-day activity charts.** The instance keeps no event log, so any such series
  would be invented from the request table and would misread "no requests" as "nobody signed in".
  Rejected; the chart says what the rows can prove.