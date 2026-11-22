# Lane 3, slice 4 — the settings admin panel

**Date:** 2026-11-19
**Council:** [lane-3-slice-4-council.md](./lane-3-slice-4-council.md) — Option A, decided by the
user on 2026-11-19.
**Fixed point:** `main` at `843e580`.

## 1. Goal

Close lane 3 by making `/settings` the screen the `/setup` copy already promises: an admin can
create accounts, change a role, ban and unban, see whether each app connection was ever
tested, and see what instance they are running. One page, no new route, no migration.

The three user-facing jobs, in the order they appear:

1. **Keys** — unchanged forms, plus one honest line above each arr form saying when it was
   last checked and what answered.
2. **Accounts** — list, create (initial password typed by the admin), change role, ban/unban.
   No delete.
3. **Instance** — app version, the database file the server opened, and whether the schema is
   current.

## 2. Decisions

From the council (§9), all confirmed by the user:

| # | Decision | Why |
| --- | --- | --- |
| D1 | Create + role + ban/unban; **no delete** | Delete is the only irreversible act and forces re-auth; ban ends sessions and is reversible |
| D2 | Initial password **typed by the admin** (min 10), told to the person; admin resets a forgotten one | There is no email path; no new user surface; the cost (admin knows it) is named |
| D3 | **No self-service password change** in this slice | A separate surface; deferred explicitly, not smuggled in |
| D4 | Test **stamp**: past tense, written only for a test of the saved row, cleared by save, never refreshed on load | "Did this ever work?" answered without a claim the server cannot keep |
| D5 | **About block only**; no editable timeouts/TTL, no cache-clear danger zone | A knob whose effect is invisible here; a destructive control nobody asked for |
| D6 | **One page**, sections `Keys` / `Accounts` / `Instance`; "Accounts", not "Users" | Header is full at 375; one guard, one tab order, one capture |
| D7 | Invariants live in the server function, mutations go through `getAuth().api`, no re-auth | A stolen admin session can already rotate every key; the admin role is the authority |
| D8 | The last admin and self-protection are enforced **and** not offered in the UI | Server is the gate; the UI explains instead of failing after the click |

## 3. Data

No migration. Two `app_setting` keys, written by the settings seam only:

```
arr.check.radarr  = {"ok":true,"version":"5.2.6","at":1763600400000}
arr.check.sonarr  = {"ok":false,"version":null,"at":1763600400000}
```

- `at` is epoch milliseconds; the page renders a relative past tense from it.
- `ok:false` stores no version and no message. The message belongs to the action response,
  not to a persisted line.
- `clearCheckStamp(type)` is called by `saveIntegration` after a successful write, inside the
  same function — not by a caller that might forget.

No new table, no column, no `EXPECTED_MIGRATION_COUNT` change.

### 3.1 Stamp write rule

A test writes a stamp **only** when all of these hold:

1. the secret field was blank (the stored key was used), and
2. the normalized URL equals the stored row's URL, and
3. a stored row exists, and
4. a request was actually attempted (`result.attempted`).

Rule 4 was added after review: a stored key that no longer decrypts, or a URL that fails
normalization, returns before any fetch. Stamping that would turn "Not tested yet" into
"Last check failed · just now" for a check that never ran.

A test of typed-but-unsaved values is a rehearsal; it must not vouch for an address nobody
saved. The stamp is written by the same server function that runs the test, so "test" and
"stamp" cannot drift apart.

### 3.2 Relative time

`just now` (< 60 s), `N minute(s) ago`, `N hour(s) ago`, `N day(s) ago`. Rendered on the server
at request time; there is no timer and no client re-render. A page left open may show an older
relative time than the clock — that is acceptable and honest; the absolute truth is "last
check". It never says "Connected" or "Online".

## 4. Accounts — server policy

New module `src/server/auth/users.ts`. Types:

```ts
export type Actor = { id: string; role: "admin" | "user" };
export type UserSummary = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
  banned: boolean;
};
```

- `listUsers(): UserSummary[]` — read-only Drizzle query, oldest first.
- `createAccount(actor, input, deps)` — name 1–80, email lowercased and shape-checked, password
  10–256 through `passwordProblem` (the house rule the bootstrap already uses; the spec's
  original 10–128 was an arbitrary second ceiling), role fixed to `user`. Calls
  `api.createUser({ body: { name, email, password, role: "user" }, headers })`. Better Auth
  does **not** enforce the min length on admin create, so this module does. Duplicate email
  maps to one sentence.
- `changeRole(actor, userId, role, deps)` — `user` or `admin`.
- `setBanned(actor, userId, banned, deps)` — `banUser` writes `banExpires: null` (no expiry
  UI); `unbanUser` clears the ban. Unban does not change the role.
- `deps = { api: getAuth().api, headers }` injected by the action; tests pass a stub.

Invariants, all in this module, all tested:

1. `actor.role === "admin"`, else `{ ok: false }`.
2. The actor cannot change their own role or ban themselves.
3. Demoting or banning an **unbanned admin** is refused when no other unbanned admin exists.
   The sentence and the count live in one exported `lastAdminReason(target, all)`; the page
   renders it and the mutations refuse on it, so the hint cannot disagree with the server.
   A banned admin is never "the last admin": acting on them cannot reduce who can sign in.
4. Mutations go through the plugin API, never a direct write to `user`/`session` — that is what
   gives ban-ends-sessions and fresh-role-per-request for free.
5. A module-level promise queue serializes check-then-write across these mutations. One process
   owns the database, so this closes the read-then-write race the council named.
6. No password, hash, session token or plugin error body is returned, logged, or rendered.

The panel never computes policy from the form: the actor is the server session; the target row
is re-read inside the queue.

## 5. The page

`/settings` keeps its `requireAdmin()` guard and dynamic rendering. Sections in order:

### 5.1 Keys

`h2` "Keys". The three existing cards become `h3`; their forms do not change. Above each arr
form, under the "Current key" line:

| State | Line |
| --- | --- |
| configured, stamped, ok | `Last check passed · v5.2.6 · 4 minutes ago` (version only when present) |
| configured, stamped, failed | `Last check failed · 2 hours ago` |
| configured, never tested | `Not tested yet` |
| unconfigured | no line |

A failed line takes the danger tone (`text-danger`); a passed or never-tested line is muted.
Without that, a persisted failure renders exactly like the neutral "Current key" label above it —
the first gate caught this, and `settings-stamp-failed-375-dark.png` now photographs it.

The encryption sentence stays at the top of the page exactly once.

### 5.2 Accounts

`h2` "Accounts", intro: "Everyone who can sign in. New accounts are created here; there is no
public sign-up."

Create form: `Name`, `Email`, `Initial password`; help "At least 10 characters. Tell them this
password; you can reset it for them later."; button `Add account`. Success:
`<Name> can sign in now with the password you set.` The password field clears on success.

Each account is a stacked card at every width (never a table):

```
Dana Whitmore                    [Admin] [Banned?]
dana@example.com
[Role: User ▾] [Save role]   [Ban]        ← other accounts
This is you.                              ← the signed-in admin
The last admin can't be demoted or banned. ← your row, when you are the only admin
```

- Role control and Ban are **not rendered** on your own row or on a last-admin row; the
  explanation is a sentence, not a disabled control.
- The last-admin sentence is rendered on **your own** row when you are the only unbanned admin.
  That is the only reachable placement: the viewer is always an unbanned admin, so any *other*
  admin has the viewer beside them and can never be "the last". The server still refuses inside
  the mutation queue against a fresh count; the sentence exists so the refusal arrives before the
  click instead of as an error after it.
- Ban is a two-step inline confirm in the row: `<Name> will be signed out and can't sign in
  until unbanned.` → `Ban <first name>` / `Cancel`. No modal. Unban is one click.
- A banned row reads `Banned` and keeps the Unban control.

### 5.3 Instance

`h2` "Instance", intro: "What this instance is running."

- `Version` — `loadEnv().appVersion`.
- `Database` — `loadEnv().databasePath`, in mono, wrapped so a long path does not overflow 375.
- `Schema` — `Current (4 of 4 migrations)` or `Behind (3 of 4 migrations) — run npm run
  db:migrate and restart`. The count comes from `__drizzle_migrations` and
  `EXPECTED_MIGRATION_COUNT`.

## 6. What changes, file by file

| File | Change |
| --- | --- |
| `src/server/auth/users.ts` | **new** — list, create, role, ban/unban, invariants, mutation queue |
| `src/server/settings/checks.ts` | **new** — read/write/clear the stamp, write rule, relative formatter |
| `src/server/settings/index.ts` | export the check functions |
| `src/server/settings/integrations.ts` | `saveIntegration` clears that type's stamp on success |
| `src/server/settings/arr.ts` | `ConnectionResult` gains `version` and `attempted`; the stamp needs both |
| `src/server/db/schema-status.ts` | **new** — `readSchemaStatus()` (applied, expected, current). Moved out of `migrations.ts` because `tests/health.test.ts` mocks that module wholesale to vary the expected count, and the real query must still run under the mock |
| `src/app/api/health/route.ts` | use `readSchemaStatus()`; response shape unchanged |
| `src/app/(app)/settings/actions.ts` | `createAccount`, `changeRole`, `setBanned`; each re-checks admin |
| `src/app/(app)/settings/page.tsx` | fetch users, stamps, schema; render sections |
| `src/app/(app)/settings/settings-form.tsx` | cards become `h3`; state line, danger-toned when the stored check failed; no form behavior change |
| `src/app/(app)/settings/accounts.tsx` | **new** client component: create form, rows, role form, inline ban confirm |
| `tests/users.test.ts` | **new** — invariants, validation, plugin errors, plugin-API-only calls |
| `tests/users-plugin.test.ts` | **new** — the real `getAuth().api`: ban ends a live session, demotion lands next request |
| `tests/settings.test.ts` | stamp write rule, `attempted`, save clears, formatter |
| `scripts/capture.mjs` | accounts, stamp, instance assertions; three new shots |
| `scripts/arr-stub.mjs` | answer `/api/v3/system/status` so the test names a version |
| `docs/notes/capture-harness.md` | the new shots, and the `waitForText` helper |
| `docs/evidence/` | generated shots and notes |

No file under `src/server/arr/**`, `/requests`, `/browse`, title or season pages changes.

## 7. Evidence

**Unit** (`npm test`):

- self role change and self ban refused;
- last-admin demote and ban refused; allowed when a second admin exists;
- non-admin actor refused on all three mutations;
- create validates name, email, the 10–256 password bounds, and maps a duplicate email;
- create calls `api.createUser` with `role: "user"` and never returns the password;
- ban calls `api.banUser` with no `banExpiresIn`; unban calls `api.unbanUser` (both asserted);
- a plugin error becomes one fixed sentence, and neither the response nor stderr carries the raw
  text ("Unique constraint…", a Postgres URL);
- a banned admin is not treated as the last admin;
- a stamp is written only for a stored-row test that actually attempted a request; save clears
  it; formatter boundaries;
- **against the real plugin** (`tests/users-plugin.test.ts`): a created account can sign in; a
  ban deletes its session rows and the old cookie stops resolving; a demotion to `user` is read
  from the same session on the next request, with no re-sign-in.

**Capture** (one run, `npm run capture`):

- the Accounts section renders the signed-in admin and, after the form, a second account;
- the new account survives a reload and reads `User`;
- the admin's own row has no role control and no Ban, says `This is you.`, and — being the only
  admin — carries the last-admin sentence;
- changing the new account's role shows `Admin`, and changing back shows `User`;
- Ban shows the inline confirm, then `Banned` and `Unban`; unban restores `User`;
- after saving Radarr and testing with a blank key against the stub, a reload shows
  `Last check passed · v…`; saving Radarr again removes it (`Not tested yet`);
- a stored-row test against a closed port reloads to `Last check failed · just now` in the
  danger tone, and restoring the stub returns it to `Last check passed`;
- a typed, unsaved test writes no stamp (asserted after a save, where a stamp could exist);
- Instance shows a version, a database path, and `Current (4 of 4 migrations)`;
- no page overflows horizontally at 375; the settings keyboard pass reaches both integrations,
  the role control, Save role, Ban, the create fields and Add account (23 stops, all ringed);
- three shots: `settings-accounts-375-dark.png`, `settings-accounts-900-light.png` and
  `settings-stamp-failed-375-dark.png`;
- the matrix shots include the new sections.

**Gate:** one `perception` score at 8 or above on the shots and the thesis in the council §4.

## 8. Risks, and what would refute this

| Risk | Refutation |
| --- | --- |
| Better Auth admin `createUser` skips the min-password rule | A test posts a 9-character password and gets a refusal from our module |
| An action is reachable without an admin session | A test calls each mutation with a `user` actor; every one refuses |
| The last-admin check races a concurrent write | The mutation queue serializes check and write; a test issues two demotions at once and exactly one survives |
| A stamp survives a save and vouches for a replaced key | `saveIntegration` clears it; a test saves twice and asserts the stamp is gone |
| A typed-but-unsaved test writes a stamp | The write rule requires the stored secret and URL; a test proves no write |
| The 375 page grows into a sideways scroll | Capture measures `scrollWidth <= clientWidth`; rows are stacked cards, no table |
| Plugin error text leaks internals | Errors map to fixed sentences; a test asserts the raw message is absent |
| The initial password is logged | The module never writes it; a test asserts the response and stderr omit it |

## 9. Out of scope

Delete account; force-password-change; self-service password change; invites; email; MFA/SSO;
impersonation; editable timeouts/TTL; cache-clear danger zone; request-defaults summary on
settings; a `/settings/accounts` route; any change to the request path, the arr add flow, the
arr client, browse, titles or seasons; a new dependency; a migration.

## 10. Done when

The three sections render at 375 and 900 in both themes with no page overflow; creating an
account, changing a role, banning and unbanning all work from the UI and survive a reload; the
last admin and your own account cannot be demoted or banned, and say why before the click; a
stored-row test leaves a past-tense stamp that a save clears, and a typed test leaves none;
Instance states version, database and schema currency; `npm test` and `npm run build` are
green; one `npm run capture` passes every assertion and writes the shots; `/code-review` is
clean; the `perception` gate is **8 or above**.

## 11. As built

**Gate:** `perception`, target 8, scored **8/10 — Clean & Clear** on 2026-11-19 (iteration 2;
iteration 1 scored 7/10). Verdict: ship. The two flaws the first score named were fixed and
seen in the second run's evidence: the persisted failure line takes `text-danger`
(`settings-stamp-failed-375-dark.png`), and the last-admin sentence renders on the viewer's own
row, the only reachable placement.

Two nits were accepted rather than fixed:

1. `Ban` is a ghost button beside a bordered `Save role`, so at a glance it can read as a label.
   It is a destructive secondary action that sits where the eye expects it, and a bordered red
   button would outweigh the `Unban` it becomes.
2. The matrix shots were taken before the keys were saved, so "configured with a passing stamp"
   is photographed at 375 dark and 900 light only, and the inline Ban confirm is asserted but
   not photographed.

### Deviations from the written plan

- **Password ceiling.** The spec said 10–128; the module reuses `passwordProblem`, the
  bootstrap's 10–256 house rule. §4 was amended rather than adding a second ceiling.
- **`readSchemaStatus` has its own file** (`src/server/db/schema-status.ts`), not
  `migrations.ts`: `tests/health.test.ts` mocks that module wholesale to vary the expected
  count, and the real query has to keep running under the mock.
- **Stamp rule 4 (`attempted`)** was added after review. A stored key that no longer decrypts,
  or a URL that fails normalization, returns before any fetch; stamping that would claim a check
  that never ran.
- **`setBanned`** replaced the planned `banAccount` name; `ArrCheckValue` gained `failed`, and
  `ConnectionResult` gained `attempted` and `version`.
- **`lastAdminReason(target, all)`** is the single source for the sentence and the refusal; the
  page had re-derived the count and could disagree with the server.
- **`tests/users-plugin.test.ts`** was added by review: the design leans on two Better Auth
  behaviours (a ban deletes the account's sessions; a demotion lands on the next request), and a
  stub would pass even if the plugin stopped doing either.

### Review fixes

A stamp was written for a never-run test; a banned admin was wrongly counted as the last admin;
`isAdmin`/`currentActor` and the `NOT_ADMIN` sentence were duplicated; the view re-derived
last-admin; three exports were unused (`configured`, `CheckStamp`, `normalizeArrBaseUrl`);
`emailTaken` leaked; a dead role check remained; role-change waits could race the server action
(now `waitForText`); a typed test could match an old status node. All fixed before the gate.

Accepted duplication: `Feedback` exists in three shapes (`AddAccount`, the two row forms, and
the integration form's own state line), and `Badge`'s pill styling is inlined in `accounts.tsx`
rather than moved to a shared component — each is a three-line pattern used in one place on this
page, and extracting it would hide the markup the capture asserts.

### Numbers

- `npm test` — 23 files, 250 tests.
- `npm run build` — compiled, TypeScript clean, every route emitted.
- `npm run capture` — **271/271 assertions PASS, 0 FAIL**; three new shots; `capture.md` and
  `keyboard.md` regenerated; 23 settings tab stops, all ringed.