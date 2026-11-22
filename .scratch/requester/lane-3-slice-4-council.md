# Council — lane 3, slice 4: the settings admin panel

**Date:** 2026-11-19
**Fixed point:** `main` at `843e580` (slice 3 closed; that commit is docs-only).
**Convened because** four triggers held: a new user-facing surface, it crosses the auth/user
seam, it is expensive to reverse once accounts exist, and more than one design was credible.
**Brief:** [lane-3-slice-4-council-brief.md](./lane-3-slice-4-council-brief.md) — every seat
received it before proposing. Round-1 proposals, verbatim, are also kept in
[lane-3-slice-4-proposals.md](./lane-3-slice-4-proposals.md).

## Seats

| Seat | Agent | Model |
| --- | --- | --- |
| Chair | `task-orchestrator` (this session) | `deepseek-v4.1-flash-1017#low` |
| Shape | `plan-architect` | `deepseek-v4.1-flash-1017#high` |
| Experience | `quality-gatekeeper` | `deepseek-v4.1-flash-1017#high` |
| Risk | `security-auditor` | `glm-5.3#high` |

Routability: all four answered on 2026-11-19; no fallback was needed. Gate and audit keep
separate lineages, as the project's seat rules require.

## 1. Question, constraints, non-goals

**Question.** What should lane 3 slice 4 ship so the admin panel is *done* — users,
connection-test depth, settings depth — without reopening lane 2 or duplicating `/requests`?

**Constraints.** One Next process, standalone, App Router, Tailwind 4, Drizzle + SQLite; no
new dependency; every settings action re-checks admin itself; no secret leaves the server
unmasked; no public signup, invites deferred; one capture, one `perception` gate at 8; dev on
`:3001`, capture on `:3100`.

**Non-goals.** Invites; email/password-reset mail; MFA/SSO; impersonation UI; per-user
preferences; multi-tenant; per-request overrides; any change to the browse/title/season/request
path or the arr add flow; background jobs; a second settings route tree.

## 2. Proposals (round 1, verbatim)

### Chair — formed from the brief and the Better Auth source

**R1 — (b), no delete.** List, create, role, ban/unban. Deletion is the one irreversible act
and it is not needed at family scale; without it, "the account whose session is in use" cannot
be destroyed, so the hardest case disappears instead of being guarded. Invariants enforced in
the server function, not the UI: never change or ban yourself; never leave zero unbanned
admins (checked inside the same transaction as the write, through better-sqlite3's
synchronous `transaction`). The admin types the temporary password (there is no email path;
the password *is* the delivery). Known cost, named: there is no self-service password change
today, so a created password stands until an admin resets it. Adding one is a separate
surface and is deferred, not smuggled in.

**R2 — (b), with past-tense copy.** One Test button per card keeps working with the form's
values, and with the stored key when the field is blank. What is added is a *stamp*: the last
check's outcome, version and time, stored under `arr.check.<type>` in `app_setting`, cleared
whenever that integration is saved, never refreshed on page load. The copy must say "Last
check: v5.2.6, 4 minutes ago" and never "Connected" — a past event, not a present claim.
Risk is right that a stored claim goes stale; the answer is honest tense and invalidation, not
amnesia. No "Test everything".

**R3 — (c), pruned.** About block: app version, the database file the server actually opened,
and whether the schema matches `EXPECTED_MIGRATION_COUNT`. No editable timeouts/TTL (a knob
whose effect is invisible here, and the 5 s test timeout belongs where it is), no danger zone
(a destructive control nobody asked for). "Settings depth" is the admin being able to answer
"what is this instance, and is it current?" from the screen they already open.

**R4 — invariants + tests, no re-auth.** The admin role is the authority; a stolen admin
session can already rotate every key, so a password step is theatre here. But the invariants
must be *tested*, not assumed, because the plugin does not enforce them: `banUser` deletes the
user's sessions (`node_modules/better-auth/dist/plugins/admin/routes.mjs`), `findSession`
joins the user row fresh (`db/internal-adapter.mjs`), and `cookieCache` is off
(`src/server/auth/index.ts`), so a ban ends the session and a demotion lands on the next
request — pin all three with tests. `setRole` itself has no last-admin or self checks; those
are ours.

**R5 — one page, three sections: Keys, Accounts, Instance.** No new route. "Accounts", not
"Users". One guard, one tab order, one capture run.

### Shape seat (`plan-architect`)

**R1 — (b).** Create with an admin-typed temporary password (there is no email path, so the
password *is* the delivery), change role, ban/unban. Not (c): delete plus force-change needs a
`mustChangePassword` column and invents a lifecycle nobody asked for. Rule, enforced
server-side: an admin may never demote or ban themselves; another admin's demote/ban is
refused when it would leave zero admins. Deletion is out of scope, so "the account whose
session is in use" cannot be destroyed at all — that removes the hardest case rather than
guarding it.

**R2 — (b), additively.** One Test button stays (form values, stored key when the field is
blank), because first run must test *before* saving; a test that used the stored row writes a
per-type stamp in `app_setting`, and any save clears it. No "Test everything": it multiplies
round trips and tempts one blended failure sentence.

**R3 — (c) + (d), narrow.** About block: app version, migration count, user count, cache TTL —
read-only, no new state. Danger zone: one confirmed "Clear shelf snapshots" calling the
existing `clearRowSnapshots`; per-title rows untouched. Not (b): an editable timeout puts a
config read on every arr call and makes timeouts unexplainable. Not (a): "depth" would then be
a claim with no surface.

**R4 — small, because R1 has no delete.** Ban also deletes that user's session rows in the
same write (the FK cascade covers delete, not ban; `foreign_keys = ON` is already set). Cookie
cache is already off, so the next request is signed out — verify this with a test, don't
assume it of Better Auth 1.7. No re-auth: the admin role is the authority, and a stolen admin
session can already rotate every key.

**R5 — one page, three sections.** Keys / Users / Instance inside `/settings`, `h2` per
section, users as stacked cards at 375, never a scrolling table. One guard, one tab order, one
capture run, no new header link — a second header link already measured the account name down
to 22px.

**Shape.** No new routes. Data: read-only user list through a new `src/server/auth/users.ts`
(Better Auth's server API stays inside the auth seam); stamps as `arr.testedAt.radarr|sonarr`.
Actions: create/role/ban beside the page, each re-checking admin and re-reading the target row
from the DB; the self/last-admin rule lives in the server function, not the client. Two client
components: users section, danger-zone confirm. No migration, no dependency.

**Cost.** Two server modules, one client section, an about block; two `app_setting` keys; a
longer page (more scroll in the 375 shots); capture gains a seeded second user and one
fresh/stale stamp assertion; keyboard read-through re-measured (16 → ~28 stops).

**Risk accepted.** The page is long and the last-checked stamp is only as honest as its
invalidation, so save must clear it.

**Defer.** Delete/force-change, invites, email, Test everything, timeout/TTL, impersonation,
`/settings/users`.

**Change my mind if.** A user needs more than four controls (split the route, link from the
page); the 375 list needs horizontal scroll; or a test shows a ban does not end a live session.

### Experience seat (`quality-gatekeeper`)

**R1 — (b), and no delete.** Two guards visible before the click, not errors after it: you
cannot change your own role or ban yourself, and the last admin's role control and Ban are
never offered — one sentence stands in their place: "The last admin can't be demoted or
banned." Banning ends that account's sessions at once; the row reads "Banned · signed out",
and unban restores the role. (c)'s delete is the only irreversible act on the page, and it is
what forces a re-auth modal — so (c) buys a lifecycle nobody asked for plus a bad screen.

**R2 — (b).** The card's state line becomes "Connected · v5.2.6 · checked 4 minutes ago",
written server-side, and never tested automatically on load: a slow first paint that can time
out is worse than a click. (c) saves one click across two cards and costs "which one failed?".

**R3 — (c) only, pruned.** Three facts a person actually asks: version, where the data file
lives, whether the schema is current. Migration count is a number with no question behind it.
(b) is a knob whose effect is invisible on this page; (d) destroys with nothing visible to
confirm it.

**R4 — admin role, one inline confirm.** Ban and role change are reversible, so a password
step is theatre. The confirm sits in the row ("Ban Dana? They'll be signed out." → Ban /
Cancel), keeping context; no modal.

**R5 — one page, three sections: Keys, Accounts, Instance.** A fourth header item clips at
375, where the header already holds wordmark · Settings · name. One page keeps one guard and
one tab order. "Accounts", not "Users": it repeats the `/setup` promise and cannot be confused
with your own account in the header menu.

**Thesis (8/10).** *Three-second read:* each card's state line — "Not set" or "Connected ·
v… · checked 4 minutes ago" — sits above its form, so "is this working?" is answered without
scrolling. *First-run path:* Settings → Accounts → Add account → email plus one temporary
password shown once → done; two moves, no invite vocabulary. *Voice:* declarative, like "Keys
are encrypted before they are stored." *Moment:* the password revealed once, with the sentence
that it will not be shown again — the `/setup` promise kept. *Friction to avoid at 375 and 900,
both themes:* a user table that scrolls sideways at 375 (rows stack: name, role, state, one
action), a disabled control with no reason, a modal, three identical "Save"s competing, a
second primary button beside a card's Save.

**Shots:** `settings-900-light.png` (whole page, one frame: order and hierarchy) and
`settings-accounts-375-dark.png` (created account: reflow, one-time password, copy).

**Cost:** one page, three sections, one stored timestamp; no route, no dependency. **Risk
accepted:** no per-section deep link, and a long scroll to Accounts at 375. **Change my mind:**
capture showing Accounts past four screens at 375, or more than five tab stops per account
row — then split `/settings/accounts`.

### Risk seat (`security-auditor`)

**Verdict: constraints-first position, not a menu.**

**R1 — (b).** List + create + role + ban/unban. Delete is the one action whose failure is
unrecoverable and whose session-survival semantics are the murkiest — defer it. Last-admin
rule: the action rejects any role change or ban that leaves zero unbanned admins, checked in
the same transaction as the write, not in the UI.

**R2 — (a).** The current card already tests the stored key when the field is blank — that
*is* one-click test of the saved credential. (b)'s "last checked" line is a persisted claim
that goes stale the moment the service dies; (c) adds a stateful fan-out. Both cost
truthfulness for keystrokes nobody at family scale types twice a year.

**R3 — (c) only.** A read-only "about" block adds zero new writes, zero new knobs. (b)'s
timeout/TTL are misconfiguration surface (a 60 s timeout turns every test into a hang; and
connection-test timeout is already fixed at 5 s where it belongs). (d) is a destructive
control with no user asking for it.

**R4.** Must prevent: demoting/banning the last admin, self-demote, self-ban. Banned user's
live sessions: **must be revoked server-side** — do not assume the plugin does it. No re-auth;
admin role plus the above invariants is proportionate at family scale.

**R5 — one page, sections.** Twice-a-year surface, 375 px header, tab-order evidence already
exists on one route. A `/settings/users` tree buys nothing a section anchor doesn't.

**Top failure mode:** role read from the session record (`session.ts` reads
`session.user.role`), so a demoted admin may keep admin for up to 7 days, and a banned user may
keep a working session — the panel *says* banned while the server *acts* on the old role.

**Red-team list:**
1. Self-escalation: any action path where the caller's own role or `banExpires` is settable —
   role must come from the server session, never the form.
2. Last-admin lockout: the count must race with the write (transaction), not read-then-write.
3. Session survival after ban/demotion — verify Better Auth 1.7 admin plugin revokes; if not,
   revoke explicitly.
4. Server actions callable without admin: every user action re-checks `requireAdmin`
   internally — page guard covers nothing. Next's Origin check + `trustedOrigins` cover CSRF;
   do not weaken either.
5. Error text leaking account existence: "user already exists" is acceptable *only* to a
   caller already admin; create-account failures must not be distinguishable from a login
   endpoint's perspective.
6. Tests: temporary passwords are secrets — never asserted by literal value in test files,
   never logged.

**Evidence before ship:** an audit that states each invariant above holds, plus one automated
test per invariant (last-admin, self-protect, ban-revokes-session).

**Cost:** moderate — the invariants, not the UI, are the work.

**What changes my mind:** evidence the plugin already revokes sessions on ban (cuts the
biggest cost), or multi-household deployment (re-adds delete + re-auth).

## 3. Critiques (round 2)

### Shape seat

- **Experience R2:** "Connected · v5.2.6 · checked 4 minutes ago" asserts a present state
  beside a past timestamp. Past tense only, and no word that claims now.
- **Chair R2:** a stamp written on *any* test describes the form, not the stored row. Test a
  typed-but-unsaved URL and "Last check" vouches for an address nobody saved. Write it only
  when the test used the stored row; save clears it.
- **Experience R1:** "unban restores the role" is a promise Better Auth doesn't make — ban
  sets `banned`, not `role`. Copy should read "Unbanned" and stop there.
- **Risk R4:** a seven-day window needs a cached role. `cookieCache` is off and `findSession`
  joins fresh, so a demotion lands on the next request. The leftover is `banExpires`: with no
  expiry in the UI, the action must write `null` or a timed ban silently lapses.
- **Risk R3(d):** accepted against Shape. **Chair R1:** counting the last admin inside the
  write's transaction is stricter than "refused when it would leave zero" — adopted.
- **Retraction:** the claim that ban needs our own session delete is superseded by the plugin's
  `deleteUserSessions`; the manual write is dropped, the test stays.

### Experience seat

- **Risk R2 (a) rejected.** The blank-field test works only while someone remembers what the
  page last showed; the real question is "did this ever work?" Staleness is a copy problem with
  two cures Risk accepts elsewhere: past tense and clearing on save.
- **Shape R3(d) dropped.** "Clear shelf snapshots" has no visible result: success and failure
  are indistinguishable, and it buys a confirm component for a question nobody asked.
- **R2 copy goes past tense; R3 drops user count** (the migration-count mistake).
- **Thesis wording:** the three-second read becomes a date, not a verdict — "Not set · never
  tested" / "Last check passed · v5.2.6, 4 minutes ago".

### Risk seat

- **Reconciliation.** The chair's evidence refutes the top failure mode *for paths that go
  through the plugin*: `banUser` → `deleteUserSessions`, and with `cookieCache` off plus a
  fresh join a demotion lands next request. It is withdrawn as a build item and downgraded to
  regression risk — reborn if a panel action writes `role`/`banned` to the table directly.
  Revised requirement: **mutate role/ban only through `getAuth().api`**, and pin the three
  behaviours with tests.
- **Stamp honesty** rests on every future save clearing it. Acceptable only if the clear lives
  inside the same server function as the save.
- **Shape R4's manual session delete** is drift; one mechanism, the plugin's.
- **"Unban restores the role"** is false; unban and role change stay separate actions.
- **Final:** R2 (b) only with save-clear; otherwise (a). R3 (c) only.

## 4. Experience thesis (final — travels into the spec)

**Three-second read.** Each key card carries one state line above its form — "Not set · never
tested", "Last check passed · v5.2.6, 4 minutes ago", or "Last check failed · 2 hours ago" — so
"is this working?" is answered without scrolling and without a present-tense claim the server
cannot keep. **First-run path.** Settings → Accounts → Add account → name, email, an initial
password → the row appears with its role; two moves, no invite vocabulary. **Voice.**
Declarative, like "Keys are encrypted before they are stored." **The moment.** The new row
appears with the sentence that names who it is and that they can sign in now — the `/setup`
promise kept. **Friction to avoid at 375 and 900, both themes.** A user table that scrolls
sideways (rows stack: name, role, state, actions); a disabled control with no reason; a modal;
three identical "Save"s competing; a second primary button beside a card's Save; any claim in
the present tense that can go stale.

## 5. Value trade-off register

| Trade | What it buys | What it costs | Who feels it | Reversible? | Position | Strongest counter-argument |
| --- | --- | --- | --- | --- | --- | --- |
| **T1** Create + role + ban, no delete | The `/setup` promise kept; no irreversible act | No way to remove a person; a stale account persists | The admin, once a year | Additive (delete is a later action) | **Adopt** | A departed household member keeps a valid login until banned — but ban ends sessions and is the reversible answer |
| **T2** Admin-typed initial password | No new user surface, no email, no `mustChangePassword` column | The admin knows the password; no self-service change | The new user | Additive (self-service change is a later surface) | **Adopt, and name the cost in the spec** | A generated password shown once is a nicer moment, but with no change-password UI it is equally permanent and easier to lose |
| **T3** Server-written test stamp | "Did this ever work?" answered on return | One more state to invalidate; staleness if a save forgets | The admin | Yes (delete two keys) | **Adopt** only with the clear inside the save function, past tense, stored-row tests only | Risk: a persisted claim decays the moment the service dies; the copy must never say "Connected" |
| **T4** About block, no knobs, no danger zone | Instance identity and schema currency in one frame | No editable timeout/TTL/retention | The admin | Yes | **Adopt** | Shape wanted a cache-clear; three seats judged its success unobservable |
| **T5** Server invariants + plugin API, no re-auth | No escalation, no last-admin lockout, sessions end on ban | The invariants are tests, not UI | The admin | Yes | **Adopt** | A re-auth step is defence against a stolen admin session, but such a session can already rotate every key |
| **T6** One page, three sections | One guard, one tab order, one capture | Long scroll; no deep link | The admin at 375 | Yes (split later) | **Adopt** | A `/settings/accounts` route would shorten the page and give a shareable link; the header cannot carry a fourth item |

## 6. Options table

| Option | Shape | Cost | Risk | Reversibility | What it buys |
| --- | --- | --- | --- | --- | --- |
| **A — recommended** | Users (create/role/ban) + server-written past-tense test stamp + pruned About block; one `/settings` page, three sections | Two server modules, two client sections, two `app_setting` keys, capture additions | Long page; stamp decay if invalidation slips | High — delete/add knobs are additive | Lane 3 closed; the `/setup` sentence honoured; the admin sees health and accounts in one place |
| **B — thin** | Read-only user list + existing test UI + About block | Smallest; no user actions, no stamp | The promise "accounts are created from the admin panel" stays false | High | Least code; defers the actual lifecycle |
| **C — full lifecycle** | B plus create/delete/force-change/self-service password/re-auth | Largest; a `mustChangePassword` column or a new user surface; modal | Deleting the wrong account; re-auth theatre | Low (delete is irreversible) | Complete account administration for a multi-household deployment |

## 7. Recommendation

**Option A**, with these decisions fixed:

- **R1** create / role / ban-unban; no delete; self-protect and last-admin counted inside the
  write's transaction; mutations only through `getAuth().api`; `banExpires` written `null`.
- **R2** one Test button; a stamp written only when the test used the stored row; cleared
  inside the same save function; copy in the past tense; never refreshed on load.
- **R3** About block: app version, the database file the server opened, schema current (boolean
  against `EXPECTED_MIGRATION_COUNT`). No knobs, no danger zone.
- **R4** server invariants proven by tests: self-protect, last-admin, ban-ends-session,
  demotion-lands-next-request, unauthenticated action refused. No re-auth.
- **R5** one page, sections **Keys / Accounts / Instance**; rows stack at 375; no new route.

**Dissent recorded.** Shape wanted a cache-clear danger zone (R3d) and a manual session delete
(R4); both withdrawn on the evidence. Risk wanted no stamp and no About detail beyond three
facts; the stamp survives only under the save-clear and past-tense conditions. Experience
wanted "unban restores the role" copy; withdrawn because the plugin does not do that.

**Rejected options.** B leaves the `/setup` promise false. C is a lifecycle nobody asked for,
and delete is the one unrecoverable control.

## 8. Thread-split proposal

One slice, one thread; no new routes and no migration. Write scope:

- new `src/server/auth/users.ts` (list/create/role/ban through the auth seam, invariants here);
- `src/server/settings/` — the check stamp read/write, cleared by `saveIntegration`;
- `src/app/(app)/settings/{page.tsx,actions.ts,settings-form.tsx}` (+ one accounts component);
- `tests/users.test.ts`, `tests/settings.test.ts` additions;
- `scripts/capture.mjs`, `scripts/seed.mjs` (one second user), `docs/evidence/`.

No file outside this list changes. `src/server/arr/**` and `/requests` are read-only to this
slice.

## 9. Decision

**Status:** decided by the user on 2026-11-19.

- [x] **Option A** as recommended.
- [ ] Option B.
- [ ] Option C.
- [ ] Amend.

Answers to the open questions:

1. **Initial password — admin types it.** The admin sets a password (minimum 10) and tells the
   person; a forgotten password is reset by an admin. No self-service change surface in this
   slice. The cost is named: the admin knows the password.
2. **Settings depth — the About block only.** Version, the database file the server opened, and
   whether the schema is current. No editable timeouts/TTL, no cache-clear danger zone, no
   request-defaults summary.
3. **Test memory — the past-tense stamp.** Written server-side only when the test used the
   saved row, cleared inside the save function, never refreshed on load, and worded as a past
   fact.

The spec is [lane-3-slice-4.md](./lane-3-slice-4.md).