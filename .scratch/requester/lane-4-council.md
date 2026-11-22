# Council — lane 4: ops and update availability

**Date:** 2026-11-22
**Fixed point:** `main` at `e10d1b5`.
**Brief:** [lane-4-council-brief.md](./lane-4-council-brief.md) — sent verbatim to all three seats.
**Convened because** four triggers hold: a new user-facing state, a new outbound transport, it
crosses the settings/persistence seam, and more than one design is credible.
**Prior decision not reopened:** the foundation council (`./council.md` §9, decision 2) deleted
self-update and the host watcher, keeping only the availability display. This council decides
how that display tells the truth.

## 1. Question, constraints, non-goals

See the brief. In one line: what should lane 4 ship so "whether a newer release exists" is
answered honestly on a self-hosted instance, and nothing in the app updates itself?

The constraints that decided most rows: no new dependency, no docker socket, no host watcher,
no self-update, `/api/health` untouched, one settings page, no migration, and a dead feed must
never take `/settings` down.

## 2. Proposals (one per seat, unedited)

### Shape seat — `plan-architect`

**Shape.** One module, `src/server/update/`: a pure `compareVersions`, plus `checkForUpdate`
(fetch → timeout → compare → write stamp), `readUpdateStamp`, `updateLine`. The page imports
`updateLine` only; the row is one `<div>` in the existing Instance `<dl>`. The stamp records
`{ok, current, latest, verdict, url, at}` — verdict computed at write time, so the renderer
compares nothing and capture can seed all four states with no network. Reversal is deleting the
module, the row and the env key; the `update.check` key goes inert, no migration, no other writer.

**R1 — (b) `UPDATE_MANIFEST_URL`, `{"version":"1.5.0"}`.** No repo exists to point (a) at, and
GitHub brings pagination, unauthenticated rate limits and vendor coupling for the same one fact.
(c) is two code paths for one honest answer.

**R2 — (c) 24 h TTL, synchronous on load with `AbortSignal.timeout(2000)`, plus "Check now".**
Failures are stamped too, so a dead feed costs one 2 s hit a day, never a loop. The force button
makes a post-upgrade observation deterministic.

**R3 — (a) Instance row only.** A banner needs per-route state, offers nothing to click, and the
375 header is full.

**R4 — exact sentences, no danger tone anywhere in this row:**
- unset — `Not checked: no update source is set.`
- non-numeric `APP_VERSION` — `Not compared: this build has no version number.` (and the check does not fetch)
- same — `Up to date · checked 3 hours ago`
- behind — `v1.5.0 available · checked 3 hours ago`
- ahead — `Running a build newer than the published release · …`
- failed or garbage — `Last check failed: could not read the update source · …`

Feed strings render only if they match `\d+(\.\d+)*(-pre)?`.

**R5 —** numeric dotted compare, missing segments = 0, prerelease below its release, `ahead` gets
its own sentence. When comparison is impossible, claim nothing: never "up to date" unproven.

**R6 —** `.env.example` comment, runbook "Updating" rewritten (manifest shape, TTL, manual
update), stamp cleared when the URL changes. Defer GitHub code, a release-notes URL field and any
health-endpoint flag: each is a surface with no action behind it.

**Cost:** one small module, one row, one action, ~12 tests, one capture seed, three doc lines. No
dependency, migration or new route.

**Risk accepted:** the manifest contract is ours alone, so most instances will read "no update
source is set" — the honest answer today; and one 2 s outbound fetch per day on an admin page load.

**Changes my mind:** a canonical public feed appears (then R1(a) is free), or the orchestrator
rejects any outbound request from a render (then R2(b), force-only).

### Experience seat — `quality-gatekeeper`

**R1:** (b) `UPDATE_MANIFEST_URL` returning `{version}`. No feed exists, the repo has no remote,
and GitHub owner/repo coupling buys nothing while changelogs are a non-goal. Cost: someone must
host one file before the row can say "up to date"; until then "Not configured" is the honest state.

**R2:** (c) check on settings load only when the stamp is older than **24h**, plus "Check now".
Render the stamp always; bound the check at ~2.5s and fall through to the stamp on timeout. Cost:
one possibly-slow load per admin per day. Risk: a slow feed makes a twice-a-year visit feel broken
— if 2.5s proves unreliable, fall back to (b).

**R3:** (a) one Update row inside Instance, under Schema. At 375 the header is full, and a banner
turns a passive fact into an alarm on every route. Cost: only admins who open Settings learn.

**R4:** exact copy. Unconfigured: "No release feed configured — set `UPDATE_MANIFEST_URL` to
check." Untested: "Not checked yet." Current: "Up to date · checked 2 hours ago." Available:
"v1.4.0 is available · checked 2 hours ago." Failed: "Check failed · 1 hour ago." Dev build: "dev
build — updates aren't checked." Prerelease: "v1.5.0-rc.1 is available (prerelease)." **No danger
tone on any of these.** Danger stays with "Schema behind", which actually blocks the app; a note
that cannot act must never wear the alarm colour.

**R5:** numeric segmented compare; prerelease sorts below its release; local ahead of feed →
"Up to date" (true — no newer release exists); non-numeric local → skip the check; garbage feed →
"Check failed". Never "up to date" when comparison didn't happen.

**R6:** docs + the row, nothing else. A commented `UPDATE_MANIFEST_URL` in `.env.example`, one
runbook paragraph naming the JSON shape and "nothing acts on it". `/api/health` untouched. Defer
changelog, notifications, prerelease opt-in.

**Experience thesis (perception, 8)**
- **Three seconds:** Instance reads Version → Database → Schema → Update; answer first, time second.
- **First run:** a new admin understands the row from one line with no setup; unconfigured is a
  plain fact, not a task.
- **Voice:** relative past tense; no "Connected", no green dot, no "New!".
- **Feel-good:** "Check now" settles to "Up to date · just now" in place, no reload.
- **Avoid:** a nagging banner; danger colour on a normal fact; a spinner owning the row; any dead
  "Update" control.

**Cost:** one small server module, five states, one env line.
**Risk:** most installs never host a manifest, so the feature reads "off".
**Mind-change:** a real release feed appears (manifest stays; GitHub merely hosts it), or the check
cannot stay inside the timeout.

### Risk seat — `security-auditor`

**Proposal.** Lane 4 ships an Update row in the Instance block, fed by a server-side GitHub
Releases check against a fixed host (`api.github.com`) with an `UPDATE_REPO` env value, triggered
only by an explicit "Check now" button, persisted as one stamp in `app_setting` under a single new
key.

**Abuse and exposure first.** The new outbound feed exposes one thing: this instance's IP and
existence to GitHub, only on an explicit admin click — acceptable, and a reason to reject any
automatic check. The new persisted state is a JSON stamp; the worst it can do is lie about a
version. The top failure mode is **a hostile or garbage feed convincing an operator a "newer"
release exists**, prompting a manual update from an untrusted source. Containment: the app never
acts, never links to a download, renders the tag as plain escaped text, and the runbook says
updates come from the operator's own source. A generic manifest URL (R1b/R1c) would open an
operator-configurable server-side fetch — an SSRF-shaped surface for zero benefit while no feed
exists. GitHub API needs no credential (satisfies "no secret"), is unauthenticated-rate-limited
(60/hr — irrelevant for a manual button), and constrains the target to one host.

**Rows.** **R1 (a)** — `UPDATE_REPO`, validated `^[\w.-]+/[\w.-]+$`; unset = unconfigured. Accepts
vendor coupling and the cost of publishing a real repo later. **R2 (b)** — manual only, no TTL, no
on-load fetch. Accepts staleness; the twice-a-year operator will click, and the stamp's past tense
keeps the stale answer honest. **R3 (a)** — Instance row only. A banner leaks version posture to
non-admins and forces state on every route. **R4:** unconfigured → "Update check not configured";
failed → "Last check failed · 2 minutes ago"; non-numeric local → "Update check unavailable for
local builds"; available → "Newer release v1.4.0 · checked 5 minutes ago". Only "newer release"
takes the amber/danger tone; a dead feed is not an incident. **R5:** numeric dotted compare only;
any non-parsing side, prerelease tag, feed garbage, or local-ahead → the same safe default, "Up to
date · checked …" is *not* claimed — say "Comparison unavailable · checked …". Never guess "update
available". **R6:** env example line, one runbook paragraph, the row. Defer the health endpoint
(constraint forbids), manifest support, and any changelog rendering.

**Red-team list before shipping:** (1) fetch is fixed-host HTTPS, ≤3s timeout, wrapped so
`/settings` renders without the row on any failure; (2) `UPDATE_REPO` validated before URL
construction — no path traversal into the URL; (3) feed body is untrusted: length-capped,
JSON-parse-guarded, tag rendered as text, never executed or linked; (4) writes go only to the one
`app_setting` key, only from the check path; (5) `/api/health` and its response body untouched —
the test proves this byte-for-byte; (6) logs carry the host, never a URL with a querystring; (7) a
dead/slow feed test proves the stamp is unchanged and the page is green.

**What changes my mind:** a published release channel that isn't GitHub Releases, or the user
wanting freshness without clicking — then R2(c) with a 24h TTL and the same containment.

## 3. Cross-critique

### Shape → the others

> RISK's claim that a *fixed host contains* the SSRF risk is the wrong one. `UPDATE_REPO=owner/repo`
> is still operator-controlled path input; the containment isn't the host, it's the invariant: the
> URL comes from env, never from a request, **no redirects followed**, HTTPS scheme only, response
> capped and never surfaced. GitHub also redirects release APIs, so an unguarded follow
> reintroduces exactly the hole. A manifest URL under the same invariant is no more SSRF-shaped
> than a fixed host.
>
> What it changes: I'd add "no redirect, scheme allowlist, byte cap" to my seam, and keep the TTL.
> It does not move R2. RISK's force-only makes the row permanently honest-but-empty — "never
> checked" as the steady state — which loses the lane's only reason to exist. I'm not convinced
> that is containment; it's abstention.

### Experience → the others

> **Risk's wrong claim:** a manifest fetch is SSRF-shaped. It isn't: the URL is an operator-set env
> var, never user- or request-derived, and the response is neither rendered as markup nor used to
> build a second request. Admin-set env equals root; there's no confused deputy. Changes nothing in
> my position.
>
> **Shape's wrong claim:** stamping the *verdict* at write time means the stamp compares nothing at
> render — so after an upgrade, a stamp written yesterday keeps saying "v1.4.0 is available" to a
> box already running v1.4.0. That breaks the `checks.ts` rule ("cleared when the thing it
> describes changes"). Store the remote version *and* the running version it was compared against;
> let the row re-derive, or clear on version change.
>
> **What changes:** I adopt that — my R5 gains "comparison is at render, against the current
> `APP_VERSION`." The rest stands: manifest over GitHub, no danger tone.

### Risk → the others

> **The wrong claim is SHAPE's "the stamp records the verdict at write time."** Stamp the feed's
> *latest version string* and compare at render. A verdict frozen at write time goes stale in both
> directions: after the operator updates the image, an old "update available" verdict persists
> against the new local version until someone clicks again — exactly the false claim this feature
> exists to avoid. The stamp lesson is "it may only claim a check that actually ran, and must say
> when"; the verdict is a function of the local version, which is not in the stamp's custody.
>
> **On the manifest URL: no, it is not materially worse than the arr base URLs.** This app already
> fetches operator-configured URLs server-side, admin-only, with no credential attached. My SSRF
> argument was overweighted; the real difference is that the update feed's *response body becomes a
> rendered verdict*, so the length-cap and regex-gate matter more here, not the URL itself. That
> changes my R1: I drop the GitHub coupling — it buys nothing while no remote exists — and accept
> the manifest URL with `https`-only and host validation no stricter than the arr precedent.
>
> **What survives:** manual force plus the 24h TTL is acceptable given the 2s abort and the
> dead-feed test; and I'll take Experience's no-danger-tone — my amber was borrowed from a row that
> doesn't block anything.

**What the round changed, in one place:** the feed is a manifest, not GitHub; the stamp stores the
feed's version and the comparison happens at render, never at write time; a failure *is* stamped
(counting as a check that ran) but the line never claims "up to date" from it; no danger tone; and
the containment list becomes invariants (env-only URL, no redirects, scheme check, byte cap,
regex-gated version).

## 4. Experience thesis (adopted)

The Instance block must read as **facts about this box, one per line, answer first and time
second**: Version, Database, Schema, Update. Three seconds after landing, an admin knows whether
they are current; the second clause ("checked 3 hours ago") says how much to trust it. A fresh
instance with no feed says so in one plain line and offers no dead control; a second click on
"Check now" settles the row in place, with no reload, to "Up to date · just now" or to a failure
sentence. The voice is past tense and lower-case calm: no "Connected", no green dot, no "New!",
no exclamation mark. Friction to avoid: a banner on every route, an alarm colour on a fact that
cannot act, a spinner that owns the row, and any "Update" control that looks like it will update.

## 5. Value trade-off register

| Trade | What it buys | What it costs | Who feels it | Reversible? | Position | Strongest counter-argument |
| --- | --- | --- | --- | --- | --- | --- |
| Manifest URL over GitHub API | Vendor-neutral; GitHub can merely host the file; no rate-limit/pagination code | The operator must host one JSON file; most installs will read "no source set" | Operator | Yes, an env value and one module | **Manifest** | The project will live on GitHub, so `owner/repo` is nearer zero-config — but there is no remote today, so that is future convenience bought with coupling now |
| 24h automatic check + force | The row is useful without a click; a twice-a-year admin never sees "never checked" | A daily 2 s outbound fetch during an admin render; a possibly-slow page once a day | Admin, once a day | Yes (delete TTL) | **TTL + force** | Manual-only is purer and never blocks a render; but it makes the steady state "never checked", which is abstention, not honesty |
| Instance row, not a banner | One guard, one tab order, no per-route state; version posture stays admin-only | A non-admin never learns an update exists | Admin | Yes | **Row** | An update banner is the one thing an operator would thank you for; but it nags on every page and leaks posture to every user |
| Stamp the feed version, compare at render | Never claims stale availability after an upgrade | The renderer must parse versions; a malformed local version needs its own sentence | Admin | Yes | **Compare at render** | A write-time verdict is simpler; it is also wrong the moment the image changes |
| No danger tone | A truthful row that is not an alarm | A real outage reads calm | Admin | Yes | **No danger** | Risk's amber made the failure visible; but danger is reserved for schema-behind, which actually blocks serving |
| Stamp failures too | No retry loop; "failed 2 hours ago" is true and bounded | A transient failure hides for up to 24h | Admin | Yes | **Stamp failures** | Leaving the old stamp shows "up to date" after a failed check, which is the one lie the feature exists to prevent |

## 6. Options table

| Option | Shape | Cost | Risk | Reversible? | What it buys |
| --- | --- | --- | --- | --- | --- |
| A — GitHub API, manual only (risk's first) | `UPDATE_REPO`, fixed host, click-only | Smallest surface | Vendor coupling with no remote; row steady-state "never checked" | Yes | Strongest SSRF story |
| B — Manifest, 24h TTL + force, row, no tone (shape ∩ experience ∩ revised risk) | One module, one row, one action, one env line | One file to host; one 2 s fetch/day | A dead feed; a garbage version | Yes | An honest, useful, low-noise answer with no new dependency |
| C — No network, version only | Docs only | Nothing | The lane ships nothing user-visible | — | Zero surface |
| D — Banner when available | B plus per-route state | Touches every layout | Noise; posture leak | Yes | Nobody misses an update |

## 7. Recommendation

**Adopt B.** It is the only option that keeps the lane's reason to exist (a useful answer
without a click) while accepting the two costs the seats named: a manifest the operator must
host, and one bounded fetch per admin per day. The containment list is adopted verbatim from the
risk seat, with the amendment that the manifest URL is env-only and no redirects are followed.
A and C are named and rejected: A buys coupling with no feed to point at; C abstains.

**Dissent recorded.** The risk seat's first position (manual-only, GitHub, amber) is not the
decision; its two substantive warnings survive as invariants. The shape seat's write-time verdict
is rejected on the experience seat's argument, which the risk seat independently reached.

**Open question for the user (not blocking):** the manifest's JSON shape is `{"version":"1.5.0"}`
only. If release notes are ever wanted, a `"url"` field is additive and rendered as a link —
deliberately deferred here, because a link is an action with no shipped action behind it.

## 8. Thread-split proposal

| Lane | Write scope | Depends on | Ships |
| --- | --- | --- | --- |
| 4a | `src/server/update/**`, `tests/update.test.ts` | — | version compare, fetch/stamp/TTL, line states |
| 4b | `src/app/(app)/settings/**`, `src/server/env.ts` | 4a | the Instance row, "Check now", env key |
| 4c | `scripts/{capture,update-stub,verify-config}.mjs`, `docs/evidence/**` | 4b | four states asserted, one shot, matrix notes |
| 4d | `.env.example`, `docs/ops/runbook.md`, `docs/notes/**` | 4b | operator recipe and the note |

All four land in one lane; the split is for review scope, not parallel writers.

## 9. Decision

**Status:** decided under user delegation on 2026-11-22.

The user's instruction was to continue without interruption and to interrupt only if necessary;
no open question above changes an irreversible constraint, so the chair takes **Option B** and
records it here.

- [x] Adopt **B** — manifest URL, 24h TTL plus "Check now", Instance row only, compare at render,
      no danger tone, failures stamped.
- [ ] Adopt A instead (GitHub, click-only).
- [ ] Adopt C (docs only).
- [ ] Amend.

**Decided by:** the chair, under the user's delegation **on:** 2026-11-22.