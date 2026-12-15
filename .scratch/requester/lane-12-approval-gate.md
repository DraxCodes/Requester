# Lane 12 — the approval gate

**Date:** 2026-12-09
**Status:** **built 2026-12-09** in `943ac15` (mechanism) and `d4bc34d` (surfaces). Every decision
was taken as recommended; the council was waived by the user.
**Fixed point:** `main` at `b4ff065` (603/603 tests, 54 files; `tsc --noEmit` clean; `next build`
clean; both containers built from it 2026-12-01 18:19–18:20).
**Roadmap:** Phase 4, "Approval gate for big asks" — this is the slice that phase hangs off next.
**Council:** waived by the user on 2026-12-09; the seam's triggers did hold (new user-facing
surface, crosses the ask seam, expensive to reverse once rows exist in the new states).

## 1. Goal

An ask that would cost more than the household agreed to spend does not reach Radarr or Sonarr on
the asker's tap. It becomes a row an admin can see, with the size and the free space that produced
the decision, and it moves to arr only when an admin says yes.

The asker is not punished for asking: the chip says the ask is waiting, not that it failed. The
admin is not handed a number they have to trust: the queue re-reads free space at decision time.

## 2. What already exists, and is not rebuilt here

- **The ask path**: `createRequest` (`src/server/requests/index.ts`) already orders its checks —
  owned → settled → setup → defaults → lookup → storage warning → add. The gate slots between the
  warning and `addTitle`.
- **The storage warning**: `readAskWarning` (`src/server/capacity/index.ts`) and the floor setting
  (`src/server/capacity/floor.ts`). The gate reuses its estimate and does not duplicate the maths.
- **The one write path**: `/api/request` with intents. Approval is two new intents, not a second
  endpoint.
- **Row shape**: `request` already has `origin`, `seasonScope`, `statusStale`, `lastError`; one row
  per `(mediaType, tmdbId)` via `request_title_unique`.
- **The list**: URL-driven cuts and sorts in `src/lib/request-filter.ts`; the admin overview and
  status rule in `src/server/admin/overview.ts` and `src/components/admin/status-rule.tsx`.

## 3. Decisions

Recommended option first; each is the user's to overturn.

| # | Decision | Why |
| --- | --- | --- |
| D1 | **The queue is a block on `/requests`, admin-only, above the cuts; no new nav entry** | The roadmap put it there, the asker's chip is already on the same page, and a screen that is empty most weeks does not earn a section in `AdminSectionNav`. The block hides itself when nothing is pending. |
| D2 | **Two new statuses: `pending`, `declined`; three new columns: `estimated_bytes`, `decided_by`, `decided_at`** | The row is the only history this app keeps (no event log by design). `arr_id` stays null while pending, so a pending row can never be mistaken for something arr is working on. |
| D3 | **Approval re-resolves the title from arr; nothing about the draft is stored** | An approval can be hours later; storing arr's lookup payload would be a stale copy of somebody else's data. A failed re-resolve leaves the row pending and says why — it does not decline. |
| D4 | **`confirm` cannot bypass the gate** | "Ask anyway" is the asker's answer to the floor warning, not the household's policy. The gate is evaluated on the profile that would actually be added, after any warning is answered. |
| D5 | **A repeated tap on a pending row returns the pending state; no second row, no second arr call** | The unique index already guarantees one row; the guard makes the behaviour legible. |
| D6 | **A declined row is re-askable, exactly like a cancelled one; re-asking re-evaluates the gate and overwrites the row** | The person asking again is new intent. The decline is not kept as history because this app keeps none — the alternative is a second table for a fact nobody reads. |
| D7 | **Television pends whenever `approval.tvAuto` is off (the default), with no size shown** | There is no series estimate yet (Phase 4, item 1). Refusing to invent one and letting the switch carry the decision is honest; a made-up episode count would not be. |
| D8 | **Per-type size thresholds are not shipped in this slice; the global trigger pair plus two switches is** | A per-type ceiling for TV has nothing to measure until episode sampling exists, and four dead knobs on one card is worse than two live ones. They land with the series estimator. |
| D9 | **Approving an ask that now breaches the floor needs a second, explicit tap** | The estimate is older than the approval. The admin sees the current free space and, if it has fallen under the floor, the same sentence the asker would have read. One tap of acknowledgement, no modal. |
| D10 | **`pending` counts as "needs a person", not "still coming"** | Nothing is coming until an admin says yes. The "Still coming" cut stays `requested`/`downloading`; the `status` sort puts `failed` first, `pending` second. |

## 4. The rule, in one place

```
decideAsk({ estimateBytes, freeBytes, mediaType, policy }) -> "add" | "pending"

film:
  estimate = profile MB/min × runtime            (null when either is unknown)
  pending  when estimate > cap                    (absolute trigger)
  pending  when estimate > free × percent/100     (proportion trigger)
  pending  when policy.autoMovie is off
  add      otherwise

series:
  estimate is always null in this slice
  pending  when policy.autoTv is off (default)
  add      otherwise
```

Shipped defaults, all `app_setting` keys, no migration for them:

| Key | Default | Meaning |
| --- | --- | --- |
| `approval.capGb` | `20` | A single ask above this many gigabytes always pends. |
| `approval.percentOfFree` | `10` | A single ask that would take more than this share of free space always pends. |
| `approval.autoMovie` | `on` | Films that trip neither trigger go straight to arr. |
| `approval.autoTv` | `off` | Series asks wait for a person, because nothing can size them yet. |

A trigger escalates regardless of the switch; the switch only decides the asks no trigger caught.
`0` in `capGb` means "no absolute trigger", mirroring `storage.floorGb`.

## 5. Schema and settings

- `src/server/db/schema/requests.ts`: status enum gains `"pending" | "declined"`; new columns
  `estimatedBytes` (integer, bytes), `decidedBy` (text, Better Auth user id, no FK — same rule as
  `requestedBy`), `decidedAt` (integer timestamp).
- Migration `0009`: three `ALTER TABLE request ADD ...` statements, generated with
  `npm run db:generate`. `EXPECTED_MIGRATION_COUNT` in `src/server/db/migrations.ts` goes 9 → 10,
  or `tests/migrations.test.ts` fails by design.
- `src/server/capacity/approval.ts` (new): the policy reader/writer over `app_setting` (same shape as
  `floor.ts`) and the pure `decideAsk`. Nothing here opens a socket.
- `src/server/requests/store.ts`: `recordPending` and `recordDecision` beside `recordStatus` — the
  second is the only writer of `decided_by`/`decided_at`, so "who said yes" cannot be forged by a
  refresh.

## 6. Surfaces and copy

All words go in `src/lib/request-copy.ts`, which stays the only writer:

| Surface | Says |
| --- | --- |
| Chip, asker, pending | `Waiting for approval` · sub-line "An admin has to say yes." |
| Chip, asker, declined | `Not approved` · sub-line "Ask again if it is still wanted." (chip offers the ask again) |
| Warning + gate both apply | The existing `warningSentence`, plus one clause: "It also needs an admin's yes." The confirm button reads `Ask anyway — needs approval`. |
| `/requests` admin block | Heading `Waiting for you`; each row: title, `asked by Alex · 3 hours ago`, `≈ 12.3 GB · 38.2 GB free on /storage`; buttons `Approve` / `Decline`. |
| Admin overview | One `Stat`: "Needs your decision", linking to the block; the existing "Needs attention" stays failures-only. |

- `statusRank`: `pending` = 1 (a settled answer, not progress, so a mount-time refresh cannot walk it
  backwards), `declined` = 0 (asks to be made again).
- `STATUS_ORDER` (the "Needs attention first" sort): `failed` 0, `pending` 1, `downloading` 2,
  `requested` 3, `inArr` 4, `ready` 5, `declined` 6, `none` 7.
- `StatusCounts` and `StatusRule` gain the two words; the four-segment rule becomes six segments or
  the two new ones are folded into "waiting on a person" — decided at build against the pixels.
- Free space in the queue is one `/diskspace` read per render, admin-only and `force-dynamic`, in the
  same spirit as the Integrations storage block. No polling, no new timer.

## 7. Slices, one commit each

1. `feat(request): hold a big ask for a decision` — statuses, columns, migration 0009, expected
   count, store writers, `approval.ts` policy + pure `decideAsk`, unit tests. No behaviour change yet.
2. `feat(requests): put a held ask in front of an admin` — the gate in `createRequest` (after the
   storage warning, before `addTitle`), the pending guard, `approveRequest`/`declineRequest`,
   `approve`/`decline` intents on `/api/request` with an admin re-check, tests against the stub-arr
   harness (`approve` writes once; `decline` writes nothing; re-ask after decline re-evaluates;
   series pends; `confirm` alone does not pass the gate).
3. `feat(requests): show what is waiting for you` — the admin block, chips, filter/sort/overview
   numbers, copy, tests, and a seeded pending row in `npm run seed` so `npm run capture` can shoot it
   at 375 and 900 in both themes.
4. `feat(settings): decide what may skip the queue` — the card under Storage (cap, percent, two
   switches), the server action with the same repeat-the-number-back habit as the floor, tests.
5. `docs(roadmap): record the gate as built` — plus a `docs/notes/` entry if the slice pays for a
   gotcha.

Not in this slice: series size estimates (Phase 4 item 1), provisioning quality profiles (item 4),
any notification to admins when something pends (the webhook still fires only on *ready*), and any
per-type thresholds (D8).

## 8. Verification

- `npm run verify` (typecheck + tests + build) with the real output pasted, per `AGENTS.md`.
- Migration applies through the container entrypoint on restart; `/api/health` answers 503 until the
  database is at 10 of 10, which is the proof the probe works, not a bug.
- Both containers: `docker compose build requester && docker compose up -d requester`, then
  `npm run dev:docker:update`; check `:3000` and `:3001` (307 → login, then the new queue).
- One real walkthrough with a seeded small disk: a 100 GB ask pends, appears on `/requests` for the
  admin, approving it writes to arr and the row leaves the queue, declining it writes nothing.
- `npm run capture` regenerated, `perception` scored ≥ 8 on the new block at both widths and themes.

## 9. Security lens

- `approve`/`decline` are checked server-side on every call (`getSessionUser().role === "admin"`);
  the page guard does not cover a route, which is the rule the settings actions already state.
- A non-admin POST changes nothing and gets 403; the row's state is not echoed.
- `decided_by` stores a user id, never a name; nothing in the queue response carries a secret.
- No new egress: the only sockets are the same `/diskspace` and manual-approve lookup arr already
  serves, and both are admin-triggered.
- The estimate is always computed on the server; a client cannot send a size, a status or a decision
  it did not earn.

## 10. Decisions taken

All five recommendations were accepted on 2026-12-09 in one line: queue on `/requests`, every series
ask waits, approve-under-floor takes a second tap, declined rows are re-askable, no council.

## 11. What was built differently from this plan

1. **A fourth column, `request.quality_profile_id`.** D2 planned three. The profile the person asked
   in has to survive until approval, or an admin's yes sends the admin's default profile and silently
   upgrades the ask that was refused. The migration carries it, and `approveRequest` sends that id
   rather than whatever setup says.
2. **Two commits, not five.** The tests forced the split: nothing typechecks while the new statuses
   exist without the words that render them, and the queue has no writer until the gate does.
   `943ac15` is the mechanism; `d4bc34d` is the surfaces.
3. **The warning carries `needsApproval`.** The plan had the asker learn about the queue after
   confirming the floor. Both decisions now come from one read of arr's numbers, so the warning says
   both facts at once and the confirm button reads "Ask anyway — needs approval".
4. **`readAskWarning` keeps its early return.** With the floor off it asks arr nothing, so its
   existing contract and test hold; `createRequest` reads `readAskFacts` directly.
7. **Per-type thresholds landed after this slice too.** D8 deferred them because a TV ceiling had
   nothing to measure; the estimator fixed that. `approval.tvCapGb` / `approval.tvPercent` are read
   by `decideAsk` for series, and an unwritten series pair inherits the film pair.

6. **Series pricing landed after this slice.** D7's premise was that nothing could size a series,
   so every one waited. `capacity/series.ts` now prices a series from the household's own episodes
   (or the profile's ceiling when there are none), and `decideAsk` applies the two triggers to both
   media types. The switch still decides anything that cannot be sized — which is the honest half of
   D7 kept.

5. **Evidence produced (2026-12-15).** `npm run capture` now seeds a waiting row (`r-pending`,
   Tom & Jerry, 12.3 GB, four hours old) and asserts the admin's queue at 375: heading `Waiting
   for you`, the title link, `asked by Alexandra · 4 hours ago`, `≈ 12.3 GB · 500 GB free on
   /storage/Movies`, `Approve` and `Decline`, above the cuts; the list row and the title chip
   wear `Waiting for approval` (the chip adds "An admin has to say yes."); the overview's
   `Needs your decision` stat is 1 and the status rule totals six including `Waiting on you`.
   `requests-queue-{375-dark,900-light}.png` is the block close up and the four `requests-*`
   shots carry it; `title-pending-*` is the asker's chip. The harness change is `5a595dd`; the
   regenerated evidence set ships in the `chore(evidence)` commit with this note.
   `tests/request-page.test.ts` still proves a member does not see the block. The perception
   gate is opt-in and was not run for this close-out.
