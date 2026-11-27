# Council — the admin panel

**Date:** 2026-11-27
**Fixed point:** `main` at `4abd7cc`
**Brief:** `.scratch/requester/lane-6-admin-panel-council-brief.md`
**Convened because** four triggers hold: a new user-facing surface, it crosses the
auth/settings/requests seams, the route and pagination contract is expensive to reverse, and
several designs are credible.

The chair seat (`task-orchestrator`) is not routable as a subagent in this harness; the
orchestrator held the chair directly. The other three seats ran as `plan-architect` (Shape),
`quality-gatekeeper` (Experience) and `security-auditor` (Risk), all read-only, all on the
models their agent config names. No seat saw another's proposal in round one.

---

## 1. Question, constraints, non-goals

The question, the fixed point, the constraints and the non-goals are in the brief and are not
restated here. In one line: turn the single `/settings` form into an administration panel with
an honest overview, graphs the data can support, SQL-level pagination, and a visible but empty
Invitations seam — without inventing metrics or adding a chart dependency by default.

---

## 2. Proposals (round one, unedited)

### Chair

**R1 — route shape: (a).** Keep `/settings`; it becomes the overview, with
`/settings/integrations`, `/settings/accounts` and `/settings/invitations` as siblings. The
header link text becomes "Admin" — shorter than "Settings", so the 375 header gains pixels, and
`app-nav.tsx` already matches `/settings/*`. H1 on the overview is "Administration". Instance
facts stay at the bottom of the overview; a fourth route for three facts is not worth a route.

**R2 — charts: (a).** Hand-rolled inline SVG, server-rendered, fills from the token classes.
No client JS, no dependency, both themes correct by construction. Each chart carries a numeric
caption that is the accessible alternative; no hover-only information.

**R3 — two visuals.** Stacked movie/TV bars over **12 weeks**, and the status mix as one
horizontal stacked bar. Twelve weeks because a quarter is what an admin expects; zero weeks draw
a baseline tick, never a fake bar. A footnote says the series comes from `request.createdAt` and
that this instance keeps no event log. Do not chart failures by raw `lastError`.

**R4 — pagination: (a).** SQL `LIMIT/OFFSET` + `COUNT`, `?page=` in the URL, one shared
server-rendered control. Accounts paginate at **10/page**; integrations are a fixed pair; the
overview previews 5 recent requests and links to `/requests` rather than duplicating it. Fix
`countRequests()`'s full-table read in the same pass.

**R5 — invite seam: (a).** A designed, empty `/settings/invitations` route. No table, no service,
no migration. The route and the section slot are the seam; the token shape gets decided when the
flow is, not before.

**R6 — first read.** A quiet health strip (what is configured, last check, schema, update), then
**four numbers** (asked this week, ready, waiting, failed), the two visuals, a five-row recent
list, and the instance facts. Accounts get a quiet line, not a tile.

### Shape (`plan-architect`)

**R1 — route tree: (a), with the label renamed.** `/settings` stays the overview;
`/settings/accounts` and `/settings/integrations` are new siblings; `/settings/invitations` is a
third (below). Reject (b): an `/admin` tree buys a redirect, a second noun in capture and nav, and
a rename of every evidence file for zero data. `app-nav.tsx` already matches `/settings/*`, so
sub-routes cost the header nothing — and "Admin" is *shorter* than "Settings", so the 375 header
gains px while the href and the legibility assertion stay put.

**R2 — charts: (a), narrowed.** One server component renders inline SVG bars, server-side, zero
client JS, `fill` from existing token classes. No recharts: default look must be re-skinned in
both themes, and tooltips are the only thing it adds. The accessible alternative is not an
afterthought — each chart carries a numeric caption line ("8 weeks · 34 requests · 21 movie / 13
TV") that is the chart's real content. Cost: no hover detail. Accepted.

**R3 — two visuals.** Weekly stacked bars, 8 weeks, movie vs TV (the only defensible time series:
`request.createdAt`), plus a status mix as one horizontal stacked bar from four honest counts.
Empty bucket = a hairline baseline, not a fake peak; empty state says "No requests in the last 8
weeks". Footnote: "Counted from when a request was first recorded — this instance has no event
log."

**R4 — pagination: (a).** SQL `LIMIT/OFFSET` + `count()`, `?page=` in the URL, one shared server
component wrapping `Link`s. Size 20. Applies to **accounts and recent requests only** —
integrations are three fixed rows and never paginate; `/requests` is out of scope. Out-of-range
clamps to `[1, lastPage]`; empty renders the designed empty state, not an error. `countRequests()`'s
`select *` fix lands in the same commit.

**R5 — invite seam: (a).** A designed empty `/settings/invitations`, one sentence, no table, no
service, no migration. A reserved `invite_tokens` table is the worst option: it will be wrong the
moment single-use/expiry/email-binding is decided, and a dead migration is a permanent tax. The
route is the seam that matters.

**R6 — first read.** A health strip (integrations configured + last check, schema, update) above
three numbers: requests this week, ready to watch, failed needing attention; then a quieter "who
can get in" line (accounts, admins, active sessions). Instance detail moves down.

**Seams.** `src/server/admin/overview.ts` — typed aggregates only (`requestsPerWeek`, `statusMix`,
`failureCounts`, `accountCounts`, `activeSessions`). `src/server/admin/page.ts` —
`parsePage(searchParams, total, size)`. `users.ts` / `store.ts` gain `…Page({limit, offset})`
beside the existing listers, never replacing them.

**Deferred:** invite table and flow, chart interaction, per-user metrics, `/requests` paging, CSV,
any client chart code.

**Cost accepted:** an extra captured empty page; a chart with no tooltip and an ugly young
instance.

**Changes my mind:** the invite flow being decided next slice (then ship no invitations route at
all); the 375 gate finding the 8-week chart unreadable (drop to two KPI rows, keep captions); an
explicit request for hover detail (that, and only that, reopens R2b).

### Experience (`quality-gatekeeper`)

**Proposal.** The panel is a verdict first, evidence second. The overview opens with one sentence
at H1 weight — *"Healthy. 6 asked this week, 4 ready, nothing failed."* — and everything below it
is the proof for that sentence. Not eight equal cards: one number line (asked / ready / failed),
one 8-week chart, one attention list that is absent when nothing needs you. Detail moves to
sub-routes under a persistent four-item section nav, so the map never disappears.

**Experience thesis (`perception`, 8)**

- **Three-second read:** the state sentence, plus at most one accent-coloured control. If anything
  is failing, the sentence *is* the link to those requests. An admin should reach "healthy" or "one
  thing needs me" without scrolling, at 375 and 900, both themes.
- **First-run path:** land → read verdict → if configured, there is nothing to do, and that idle
  state must feel *settled*, not unfinished. If not, the sentence names the gap ("Radarr isn't
  configured") and links to Integrations. Zero questions, at most one self-resolving pause.
- **Copy voice:** declarative, present-tense facts; second person only where it saves a step
  ("Tell them this password"). No promises, no "coming soon", no explanation of the obvious.
- **One moment that feels good:** "1 failed" resolves — pressing it lands on that request with
  `lastError` visible. A number that becomes the thing itself.
- **Friction to avoid:** a young instance rendering as an empty box; skeletons on a force-dynamic
  page; a second header link that clips the account name at 375; any chart that needs hover to be
  read.

**R1** — (a), keeping `/settings*`; relabel nav and page title to "Admin" (narrower than
"Settings", so the 375 header pays nothing). Cost: the URL is the only place still saying Settings.

**R3** — One visualisation, not two. Eight weekly stacked columns (movie/TV), server-rendered,
with a caption carrying this week's total and the footnote *"Counts come from request dates; this
instance keeps no event log."* Status mix is **not** a chart — it is the number line with one thin
segmented rule beneath, so numbers and bar are one object. Empty buckets draw the baseline with "0
this week — the queue started <date>", never a lone spike.

**R6** — Health is a single quiet strip above the numbers: a `success` dot and "All configured ·
checked 2h ago · schema current", expanding to a loud sentence only for the exception. Attention
beats inventory; four status counts already say what a status chart would.

**R2** — (a): inline SVG, zero client JS, values as text, no tooltips.

**R4** — (a): `?page=` with LIMIT/OFFSET, accounts only at 10 per page; overview previews 5 recent
requests and links out.

**R5** — (a), but the empty state states today's rule ("Accounts are added by an admin, here"),
never a teaser; no reserved table.

**Cost accepted:** lower density than a conventional panel; a healthy instance looks quiet.

**Changed mind if:** admins come here to diagnose rather than confirm — then the verdict leads
nowhere and a second visualisation earns its space.

### Risk (`security-auditor`)

**Position (Risk, constraints-first).** The current posture is sound: the `(app)` layout is the
single guard, `requireAdmin()` on page, every action re-checks, secrets masked at the seam. The
panel must not trade that away for visuals.

- **R1 — (a) `/settings` overview + sub-routes.** Stays under the guarded layout; nav already
  matches `/settings/*`. A `/admin` tree adds a redirect seam and a second public path to reason
  about. Keep "Settings" — renaming is cosmetics, not worth route churn. New pages must still call
  `requireAdmin()`; the layout authenticates, it does not authorize.
- **R2 — (a) hand-rolled SVG/CSS, server-rendered.** Zero client JS means zero client-side secret
  surface and zero hydration mismatch. Recharts is a dependency and a re-skinning liability; CSS
  bars can't do stacked-by-week honestly.
- **R3 — requests per week (8 weeks, stacked movie/TV) + status mix.** Window bounded in SQL.
  **Not** failures-by-`lastError`: raw `lastError` can echo arr URLs (host, path, possibly
  key-adjacent strings) into HTML. If charted, truncate to a class. **Not** per-user anything — no
  event log.
- **R4 — (a) SQL `LIMIT/OFFSET` + `COUNT` with bounds.** Apply to accounts and any
  recent-requests table. Clamp `page` (int, ≥1, hard cap ~500; out-of-range → empty page, not
  error). Client-side paging of pre-loaded rows is the unbounded query in disguise — reject. Fix
  `countRequests()` to `count(*)` while here.
- **R5 — (a) empty section only, no table, no migration.** A reserved migration is a table nobody
  validates; a dead invite row's attempt-counter/expiry semantics get decided under no pressure.
  When it ships: **hash only** (never the token), single-use, expiry, bounded attempts,
  constant-time compare, redeem via a public route that reveals nothing on failure.
- **R6 — requests this week / ready / failed; accounts; active sessions.** Instance health as a
  compact strip. Eight tiles invite eight unbounded counts.

**Top failure modes.** (1) A sub-route rendered by the layout but missing `requireAdmin()`. (2)
Pagination params flowing into SQL unvalidated. (3) `lastError`/baseUrl text reaching HTML
unescaped or echoing secrets. (4) Overview counts reading full tables into JS. (5) Overview charts
accidentally grouping by `requestedBy` — per-user activity leakage. (6) `session.ipAddress`/
`userAgent` surfacing on a metrics tile. (7) An arr/TMDB socket fired during render (the
`resolveUpdate` precedent is allowed; a chart is not).

**Red-team list for the audit.** Enumerate every new route and action; confirm each re-checks
admin. Confirm no secret in any RSC payload/HTML (`maskedSecret` only). Confirm every aggregate has
an explicit window and `LIMIT`. Confirm no per-user, per-IP, per-device metric. If R5(b) survives:
token shape, hash-at-rest, single-use, attempt ceiling, no enumeration. Confirm empty-instance
buckets render as zero, not as an error.

---

## 3. Cross-critique (round two, unedited)

### Shape

**8 vs 12.** Hold 8. At 375 a 12-week stack gives each movie/TV segment ~8px; the split stops
being readable before the extra month earns anything. 12 is a one-constant change once the
instance has data.

**Status mix: chart vs number line.** Concede. A four-segment rule with counts beside it says the
same thing without a second axis, and stops duplicating my KPI tiles. **I drop my horizontal status
bar.**

**Page size 10 vs 20.** Concede 10 for account *cards* — 20 cards is ~3,500px of scroll at 375,
and the count is small today, so 10 is free.

**Recent requests paged vs preview.** Concede the preview. **I remove request pagination from my
proposal:** it duplicates `/requests`, which is out of scope, and it was the only thing making the
contract ambiguous. Paging applies to accounts alone; the control stays generic so a second list
costs nothing later.

**Label Admin vs Settings.** Hold Admin. The mismatch — URL `/settings`, word "Admin" — is
cosmetic and one commit to reverse; the px gain at 375 is real.

**Net change to my shape:** two concessions (R3, R4), one narrowing that *simplifies* R4, one
held. Bolder than Risk on the label, more conservative than Chair on the window.

### Experience

**Window:** 8. Twelve columns at 375 is ~20px each and hands a young instance twelve empty buckets.
I'd move only if capture proves 12 legible at 375 — otherwise the chart flatters data the instance
doesn't have.

**Status mix:** number line, firmly. A stacked status bar beside four status counts is the
eight-equal-cards failure in chart form. Chair should spend that space on nothing.

**Page size:** 10. Twenty stacked account cards on a phone is one scroll with a page control at the
bottom you'll never reach. I'd take 20 only at `sm`+, where cards can collapse to rows.

**Recent requests:** 5-row preview, "5 of 64" linking out. Paging it makes the overview a second
`/requests` and pushes the chart below the fold.

**Label:** weakest decision on the table. Side with Admin — but only if the H1 changes too; header
"Settings" above "Administration" is worse than either word alone. I'd drop the rename rather than
ship the mismatch.

**Three vs four:** concede four, with a change to my proposal — "failed" separates from
ready/waiting visually (it's an alarm, not inventory), and the verdict sentence still leads:
*"Healthy. 6 asked, 4 ready, 2 waiting, 1 failed."* Risk is right that sessions belong elsewhere.

### Risk

**Window: 8 weeks.** Twelve buckets at 375 is a squeeze that pushes toward legend-less bars; and
every week doubles the honest empty state on a young instance. 8 is the side that reads at a
glance.

**Status mix: number line.** A chart of four numbers duplicates four tiles in a second medium. One
segmented rule with counts is accessible by construction — no alt-text debt, no tooltip dependency.
Experience is right.

**Page size: 20.** Ten per page means a pagination control for a list most instances can show in
one screen; the control is the cost, the size is free. Deep-link contract is unchanged.

**Recent requests: 5-row preview.** Paging the preview duplicates `/requests`' job — same
contract, two owners, double the audit surface (and `/requests` was out of scope). Preview + link.

**Label: Settings.** I hold this only mildly: "Admin" is honest, but it renames a route identity
mid-ship for cosmetics. Chair may have it if the nav link text alone changes.

**Numbers: three, and no active sessions on the overview.** `session` rows are `ipAddress`/
`userAgent` — per-device metadata one tile away from leaking. A count is safe, but the tile invites
the detail; put it on Accounts.

**Constraint violations:** Chair's four-tile-plus-chart plus recent-plus-instance risks the
eight-equal-cards noise R6 warns against; nobody may chart raw `lastError` — Chair left failures
unplaced, and that must stay a bounded list, not a bucket.

---

## 4. Experience thesis (adopted)

At 8/10 the panel opens with a quiet health line and a small number of facts, not a wall of equal
cards. Within three seconds an admin can say whether anything is misconfigured and whether any
request needs them; if one does, the failing number is the way to it. The first-run path is:
land on Overview, read the strip, and either do nothing — a healthy instance should feel *settled*,
not unfinished — or follow exactly one link to Integrations. Copy is declarative and past-tense
about checks: "last check passed 2 hours ago", never "connected". Every visual carries a sentence
naming what it counts and the limit it cannot cross ("from request dates; this instance keeps no
event log"). The moment that should feel good is pressing "1 needs attention" and landing on the
failed request. The friction to avoid: eight equal cards, an empty chart box on a young instance,
a status chart that repeats the numbers beside it, a section strip that wraps or hides items at
375, and any chart that needs hover to be read.

The thesis travels into the spec; a `perception` gate scores the built artifact against it.

---

## 5. Value trade-off register

| Trade | What it buys | What it costs | Who feels it | Reversible? | Position | Strongest counter-argument |
| --- | --- | --- | --- | --- | --- | --- |
| R1 `/settings` tree, header "Admin", H1 "Administration" | Deep links, one nav match, one auth guard, no redirect | URL still says `settings`; the word and the path disagree | The admin reading the URL/doco | One-word commit | **Take it** | A fresh `/admin` tree makes the noun and the path agree and leaves `/settings` for keys; it also doubles the paths and adds a redirect, for no data. |
| R2 Server-rendered SVG, no chart dependency | Zero client JS, theme-correct, tiny, no supply-chain surface | No hover details, no zoom, no animation | The admin who wants to interrogate a bar | Add a library later, replace one component | **Take it** | Recharts delivers tooltips/legends in an afternoon and would look richer; the cost is a bundle and a re-skin in two themes. |
| R3 8 weeks, movie/TV stack + a four-segment status rule | Readable at 375, honest on a young instance, numbers and proportions in one object | One time series only; a young instance still looks sparse | The admin checking "what is happening" | One constant to 12 weeks | **Take it** | Twelve weeks is a quarter and shows more history; it is also ~8px segments at 375 and mostly empty today. |
| R4 SQL paging, `?page=`, accounts 10/page, 5-row preview | Bounded queries, deep links, one control that scales to Invitations | A server round-trip per page; a control on a list that may fit one page | The admin with 30 accounts | Cheap: page size and control placement | **Take it** | Client paging is instant and needs no SQL; it is also the unbounded read in disguise and cannot be linked. |
| R5 Empty Invitations route, no table | The section slot and route exist; no dead schema; the flow's shape stays open | The seam is UI-only; the token shape is still undecided | The next session building invites | Trivial: add table + flow behind the route | **Take it** | A reserved `invite_tokens` table (hash, single-use, expiry, attempts — the `bootstrap` precedent) would make the eventual flow cheaper; it also commits a shape under no pressure and adds a dead migration + `EXPECTED_MIGRATION_COUNT` bump. |
| R6 Health strip + three headline numbers + status rule + chart + preview | A first read that answers health, requests and attention; no eight-card wall | Lower density than a conventional dashboard; a healthy instance is quiet | The admin who wants every number at once | Move instance facts, add a tile | **Take it** | A denser grid of eight metrics is what "admin panel" conventionally looks like; it is also noise the user explicitly did not ask for. |
| Sessions on Accounts, not the overview | Avoids a per-device metric on the busiest surface | One click to see who is signed in | The admin checking sessions | Move one line | **Take it** | Active sessions are a real health signal and belong at a glance; the count is also one step from `ipAddress`/`userAgent` and per-device data. |

---

## 6. Options table

| Option | Shape | Cost | Risk | Reversible | What it buys |
| --- | --- | --- | --- | --- | --- |
| **A — the panel in place (recommended)** | `/settings` overview + Integrations / Accounts / Invitations siblings; server SVG; 8 weeks; status rule; SQL paging at 10; empty invitations; three headline numbers | One new route tree, capture churn, a quiet healthy state | Low: no dependency, no schema change, one auth guard | High: labels, window, page size are constants | The four jobs the user asked for, with the least new surface |
| **B — the conventional dashboard** | Fresh `/admin` tree; recharts; 12 weeks; 20/page; reserved `invite_tokens` table; eight tiles | Dependency + bundle, a redirect, a dead migration, a re-skin | Medium: chart bundle, schema shape decided early, more routes | Medium: the table and the tree are expensive to undo | Maximum at-a-glance density and richer charts |
| **C — the one-page settings** | Keep one long `/settings`; in-page tabs; CSS bars; client-side paging; an Invitations card only | No deep links, unbounded reads, a page that grows with every section | Medium: the page becomes the monolith it is today | High | The smallest diff |

**Recommendation: A.** It is the shape all four seats converged on after critique, with the
disagreements resolved as follows: 8 weeks (Shape, Experience, Risk), status as a number line with
a segmented rule (Experience, Risk; Shape conceded), accounts 10/page (Shape conceded, Experience;
Risk dissented for 20), a 5-row recent preview (all), header "Admin" + H1 "Administration" (Shape,
Experience; Risk dissented mildly), three headline numbers with "waiting" carried by the status
rule, sessions on Accounts (Risk).

**Dissent recorded:**

- **Risk** prefers 20/page ("the control is the cost, the size is free") and keeping "Settings" as
  the label. Both are constants; either can be reversed in one commit.
- **Chair** initially wanted 12 weeks and a second status chart; both lost to the 375 read and the
  duplication argument. The chair accepts 8 weeks and the number line.
- **Experience** would drop the "Admin" rename rather than ship a header word that disagrees with
  the H1; the recommendation changes both together, so the objection is met.

---

## 7. Thread-split proposal

One session, four atomic commits. Write scopes do not overlap.

| Slice | Scope | Depends on | Evidence |
| --- | --- | --- | --- |
| 1. Aggregates and paging seam | `src/server/admin/**` (new), `src/server/auth/users.ts`, `src/server/requests/store.ts`, `tests/admin-*.test.ts` | — | Unit tests: status counts, 8-week buckets including zero weeks, `parsePage` bounds, SQL `LIMIT/OFFSET` against 23 seeded rows |
| 2. Route tree and Overview | `src/app/(app)/settings/page.tsx`, `src/app/(app)/settings/integrations/page.tsx` (new), `src/components/admin/**` (new), `src/components/app-nav.tsx`, `scripts/capture.mjs`, `docs/evidence/*` | 1 | Capture: overview empty + populated, 375/900 light/dark; health strip, chart caption, no overflow |
| 3. Accounts pagination | `src/app/(app)/settings/accounts/**`, `src/app/(app)/settings/actions.ts` (revalidate paths), `tests/admin-accounts.test.ts` | 1 | Capture: page 1, page 2, roster count; keyboard pass |
| 4. Invitations seam and docs | `src/app/(app)/settings/invitations/page.tsx` (new), `docs/evidence/*`, spec/ADR | 2 | Capture: empty state at 375/900; copy states the rule, not a teaser |

The shared `Pagination` control lands in slice 1 or 3 (server component, no client JS) and is the
one the Invitations list will reuse.

---

## 8. Decision

**Decided by the user on 2026-11-27: Option A, every recommended row.**

- Route shape: `/settings` tree — Overview, Integrations, Accounts, Invitations.
- Overview: three headline numbers (asked this week, ready, needs attention), a four-segment
  status rule, and one 8-week movie/TV chart.
- Accounts: 10 per page, SQL paging, shared control.
- Label: header "Admin", overview H1 "Administration".
- Invitations: a designed empty route, no table, no migration, no flow.

No row was amended. The spec is `.scratch/requester/lane-6-admin-panel.md`.