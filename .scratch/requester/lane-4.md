# Lane 4 — ops and update availability

**Date:** 2026-11-22
**Council:** [lane-4-council.md](./lane-4-council.md) — Option B, decided under user delegation on
2026-11-22.
**Fixed point:** `main` at `e10d1b5` (lane 3 closed).

## 1. Goal

Finish the sentence `docs/ops/runbook.md` already writes: the admin panel shows the running
version "and whether a newer release exists. Nothing in the app updates itself." Lane 4 ships that
one fact, honestly, and nothing that can act on it.

Out of the foundation lane: backup and a tested restore line already exist. This lane adds:

1. an **Update** row in the Instance block, under Schema;
2. a cached answer with a **24-hour** freshness window and an explicit **Check now**;
3. an operator recipe: one JSON file, `{"version":"1.5.0"}`, at `UPDATE_MANIFEST_URL`.

## 2. Decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | **Manifest URL**, not the GitHub API | No remote exists yet; the manifest is vendor-neutral and GitHub can host the file. One code path, one honest answer. |
| D2 | **24 h TTL on page load, plus Check now** | The row is useful without a click; the force button makes a post-upgrade observation deterministic. |
| D3 | **Instance row only** — no banner | One guard, one tab order, no per-route state; version posture stays admin-only. |
| D4 | **Compare at render**, never store a verdict | A stored "available" verdict lies after the image is upgraded. The stamp stores the feed's version and when it was read. |
| D5 | **No danger tone** anywhere in the row | Danger is reserved for Schema behind, which actually blocks serving. A fact that cannot act must not wear the alarm colour. |
| D6 | **Failures are stamped** | A failed check ran; stamping it bounds the retry to once a day and replaces a stale "up to date" claim. |
| D7 | Unset, unversioned, invalid-source states **do not fetch** and say so | A check that cannot run must not claim it ran. |
| D8 | `/api/health` unchanged | The probe is unauthenticated; version posture belongs behind the admin guard. |

## 3. Data

One `app_setting` key, written only by the update module:

```json
update.check = {"ok":true,"latest":"1.5.0","at":1763600400000,"source":"https://example.test/update.json"}
```

- `latest` is the feed's **version string only** (`null` when the check failed).
- `at` is epoch milliseconds; the row renders the relative past tense from it.
- `source` is the configured manifest URL. A stamp whose source no longer matches is not used:
  a replaced feed must not inherit the old answer.
- No table, column or migration.

### 3.1 Fetch rules (all invariant, all tested)

1. The URL comes from `UPDATE_MANIFEST_URL` only — never from a request.
2. `https:` only, or `http:` when the host is loopback (`localhost`, `127.0.0.1`, `[::1]`); the
   loopback exception is for the capture stub and is documented.
3. `redirect: "error"` — a redirect re-opens the hole the host check closes.
4. 2 s abort.
5. The body is capped at 4096 bytes before parsing; `content-length` is a hint, not the cap.
6. The version must match `^v?\d+(\.\d+)*(-[0-9A-Za-z.-]+)?$`; anything else is a failed check.
7. The version is rendered as text, never as markup, never as a link.

### 3.2 The states

| State | Line |
| --- | --- |
| no `UPDATE_MANIFEST_URL` | `Not checked: no update source is set.` |
| local `APP_VERSION` is not a version (`dev`, `local`) | `Not compared: this build has no version number.` |
| configured URL is unusable | `Not checked: the update source is not a usable address.` |
| fresh, feed equal | `Up to date · checked 3 hours ago` |
| fresh, feed newer | `v1.5.0 available · checked 3 hours ago` |
| fresh, local ahead | `Running a build newer than the published release · checked 3 hours ago` |
| failed or garbage | `Last check failed: could not read the update source · just now` |

`relativeTime` is the existing formatter from `settings/checks.ts` (`just now`, `N minutes ago`,
…). No "Connected", no green dot, no "New!". The "Check now" control is not rendered in the
no-source, unversioned or unusable-URL states — no dead control.

## 4. Server module

New `src/server/update/index.ts`:

```ts
type UpdateStamp = { ok: boolean; latest: string | null; at: number; source: string };
type UpdateView = {
  state: "off" | "unversioned" | "bad-source" | "failed" | "current" | "available" | "ahead";
  line: string;
  canCheck: boolean;
  latest: string | null;
};

parseVersion(value): { parts: [number, number, number]; pre: string | null } | null
compareVersions(a, b): -1 | 0 | 1 | null      // null = not comparable
readUpdateStamp(source, now?): UpdateStamp | null   // malformed or wrong source → null
writeUpdateStamp(stamp): void
checkForUpdate({ url, now, fetchImpl }): Promise<UpdateStamp | null>  // null = not attempted
resolveUpdate({ manifestUrl, appVersion, now, fetchImpl }): Promise<UpdateView>
```

- `resolveUpdate` is the page's only entry point. It never throws: any fetch, parse or database
  failure becomes a failed stamp and a sentence.
- The TTL is 24 h, checked against `stamp.at`, including failed stamps (D6).
- `compareVersions`: numeric segments (missing = 0); a prerelease sorts below its release; two
  prereleases compare lexically; non-numeric → `null`.

## 5. The page and the action

- `src/server/env.ts` gains `updateManifestUrl: string | null`
  (`process.env.UPDATE_MANIFEST_URL?.trim() || null`).
- `page.tsx`: `const update = await resolveUpdate({ manifestUrl: env.updateManifestUrl, appVersion: env.appVersion, now });`
  and a fourth `<div>` in the Instance `<dl>` with `<dt>Update</dt>` and the line.
- `actions.ts`: `checkUpdate()` — a server action that re-checks admin (the page guard does not
  cover an action), calls `resolveUpdate` with `now` fresh and a forced check, then
  `revalidatePath("/settings")`. It returns no line: the re-render is the answer, so there is one
  source of truth on screen.
- `src/app/(app)/settings/update-control.tsx` (**new client component**): a `<form action>` with
  one ghost `Check now` button, disabled and reading `Checking…` while pending. Rendered only when
  `canCheck`. The line itself is server-rendered.
- Forced check bypasses the TTL but not the guards: no source, unversioned or unusable URL still
  do not fetch.

## 6. What changes, file by file

| File | Change |
| --- | --- |
| `src/server/update/index.ts` | **new** — parse/compare, stamp, TTL, fetch guards, line states |
| `src/server/env.ts` | `updateManifestUrl` |
| `src/app/(app)/settings/page.tsx` | the Update row |
| `src/app/(app)/settings/actions.ts` | `checkUpdate` |
| `src/app/(app)/settings/update-control.tsx` | **new** — the one button |
| `tests/update.test.ts` | **new** — compare table, states, TTL, fetch guards, stamp rules |
| `tests/health.test.ts` | pin that the probe body gains no update field |
| `scripts/update-stub.mjs` | **new** — a local manifest server with a mutable version |
| `scripts/verify-config.mjs` | `APP_VERSION: "0.1.0-verify"` (a comparable, still-local version) |
| `scripts/capture.mjs` | start the stub, assert four states, one shot, TTL proof |
| `.env.example` | commented `UPDATE_MANIFEST_URL` with the JSON shape |
| `docs/ops/runbook.md` | rewrite Updating: the manifest recipe, the TTL, "nothing acts on it" |
| `docs/notes/capture-harness.md` | the new shot and the stub |
| `docs/evidence/**` | generated |

No file under `src/server/arr/**`, `src/server/settings/**` (except the env import), browse,
title, season or request pages changes.

## 7. Evidence

**Unit** (`npm test`):

- compare: patch/minor/major, segment count, `v` prefix, prerelease below release, two prereleases,
  garbage → null;
- each state's exact sentence, including no-source and unversioned **without a fetch**;
- TTL: 23 h uses the stamp and fetches nothing; 25 h fetches once;
- a source change makes the old stamp unusable;
- forced check bypasses the TTL;
- a dead port, a 500, non-JSON, an oversized body and a non-version string each write a failed
  stamp and replace a previous "up to date" stamp;
- a redirect is refused (`redirect: "error"`) and a non-loopback `http:` URL is not fetched;
- the version string is never interpolated as HTML (the row is text);
- `checkUpdate` refuses a non-admin.
- `/api/health` body is byte-for-byte `{ok:true,version}` (no update fields).

**Capture** (one run, `npm run capture`):

- first `/settings` load fetches the stub once ("Up to date · checked just now");
- a reload within the TTL adds **no** second fetch;
- "Check now" with the stub at `9.9.9` turns the row to `v9.9.9 available · checked just now`
  in place, with a shot (`settings-update-375-dark.png`);
- the stub failing turns it to `Last check failed: …`, **not** `text-danger`, and a reload keeps
  the failure for the TTL (no retry storm);
- restoring `0.1.0-verify` and forcing returns `Up to date`;
- no page overflows at 375; the update button is a keyboard stop when present;
- the unconfigured state is unit-tested only (the verify server always has a stub URL); the
  capture notes say so.

**Gate:** one `perception` score at 8 or above on the shots and the thesis in the council §4.

## 8. Risks, and what would refute this

| Risk | Refutation |
| --- | --- |
| A failed check leaves a stale "up to date" | A test forces a failure over a passing stamp and reads the failed line |
| A slow feed blocks `/settings` | A stub that never answers renders the page with the old stamp in ≤2 s; a test proves it |
| A hostile feed renders markup or a link | The version must match the regex and is rendered as text; a test feeds `<img onerror>` |
| A redirect reaches an internal host | `redirect: "error"` and a test that answers 302 |
| A daily check becomes a retry loop | Failures are stamped; a test proves a second call within 24 h does not fetch |
| The version is misread after an upgrade | The comparison is at render; a test rewrites `APP_VERSION` against an old stamp |
| The update row leaks to non-admins | The page keeps `requireAdmin`; the action re-checks |

## 9. Out of scope

Self-update; docker socket; Watchtower; container recreation; release notes/changelog; a link to
the release page; notifications; telemetry/install pings; a health-endpoint version flag; a
backup-status row; per-user preferences; prerelease opt-in; a migration.

## 10. Done when

The Update row states off, unversioned, up to date, available, ahead and failed correctly; only
the states that can check offer a button; a forced check settles in place; a failure is stamped
and never claims "up to date"; `/api/health` is unchanged; `npm test` and `npm run build` are
green; one `npm run capture` passes every assertion and writes the shot; `/code-review` is clean;
the `perception` gate is **8 or above**.

## 11. As built

**Gate:** `perception`, target 8, scored **8/10 — Clean & Clear** on 2026-11-22 (iteration 1).
Verdict: ship. Every state returns a sentence, the row's one control is the quiet secondary,
and the failed line is foreground-toned without the danger colour. The gate read the shots
directly; the floor was green.

Two nits were accepted rather than fixed, because the score met the target:

1. **The 375 Instance row breaks its label column.** `Update` sits alone on its line and the
   fact plus control hang full-width beneath, while Version and Schema keep the 96px label
   column. The row still reads answer-first, nothing clips, and the Database row above already
   hangs the same way. The gate names this the single lever to a 9.
2. **`Check now` has no rest-state affordance.** It is a ghost button beside a black sentence;
   it reads as a control on hover and on focus, not on first glance. The page's precedent (`Ban`)
   is the same ghost, so changing one without the other would split the page.

### Deviations from the written plan

- **`CAPTURE_PORT` override** was added to `scripts/verify-config.mjs` (default still 3100).
  The first capture attempts failed with `EADDRINUSE` because another local process held 3100,
  then 3110; the run that produced the evidence used 3210. The default keeps the seam's promise.
- **Failures are stamped** (D6) and the risk seat's first position ("a dead feed leaves the stamp
  unchanged") was rejected: leaving the old stamp would show "Up to date" after a failed check,
  the one lie the feature exists to prevent.
- **`readUpdateStamp` rejects a non-finite `at`.** The security audit found that JSON `1e999`
  parses to `Infinity` and `typeof Infinity === "number"`, which would have made a tampered row
  look infinitely fresh. Fixed and pinned by a test.
- **The stamp's version is compared at render**, not at write time, after both the experience
  and risk seats independently rejected the shape seat's frozen verdict.
- **`UPDATE_MANIFEST_URL` is documented as credential-free**: the source is stored beside the
  result so a reload knows which feed the answer describes.

### Evidence gap

The available state is photographed; `off`, `unversioned`, `bad-source`, `never`, `failed` and
`ahead` are asserted in unit tests and the capture's text, but the verify server always has a
manifest URL, so they are not photographed. The row is legible in all four declared shots.

### Numbers

- `npm test` — 25 files, **277 tests**.
- `npm run build` — compiled, TypeScript clean, every route emitted.
- `npm run capture` — **279/279 assertions PASS, 0 FAIL**; one new shot
  (`settings-update-375-dark.png`); `capture.md` and `keyboard.md` regenerated; 24 settings tab
  stops, including `Check now`.
- Security audit — **PASS**, seven claims confirmed, one low finding (the `NaN`/`Infinity` stamp)
  and one informational note, both addressed.