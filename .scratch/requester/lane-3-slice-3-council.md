# Council — lane 3, slice 3: TV seasons and episodes

**Date:** 2026-11-19
**Fixed point:** `0e482b0` (`main`, tree clean)
**Seam:** `.opencode/workflow.json`, base `drax-ai-workflow` 0.5.3
**Brief:** [lane-3-slice-3-council-brief.md](lane-3-slice-3-council-brief.md)
**Status:** proposals in, awaiting critique round and the user's decision

## Seats

| Seat | Agent | Model | Lens |
| --- | --- | --- | --- |
| Chair | `task-orchestrator` | `surplus/deepseek-v4.1-flash-1017` | brief, triage, recommendation |
| Shape | `plan-architect` | `surplus/deepseek-v4.1-flash-1017` | seams, reversibility, cost |
| Experience | `quality-gatekeeper` | `surplus/deepseek-v4.1-flash-1017` | the felt read, the thesis |
| Risk | `security-auditor` | `surplus/glm-5.3` | abuse, exposure, failure modes |

Two lineages: DeepSeek on chair/shape/experience, GLM on risk. Chair, shape and experience
share a model, so the gate's opinion is checked against the risk seat rather than against the
seat that would write the code — the AGENTS.md caveat, recorded here rather than hidden.

## 1. Question, constraints, non-goals

The question, the seven trade-off rows (R1–R7), the constraints and the non-goals are in the
[brief](lane-3-slice-3-council-brief.md) and are not restated. The short form: **where do
seasons and episodes live, when are they fetched, and what is cached — without widening lane 2's
request from "this series" to "these seasons"?**

## 2. Proposals

### Chair — recorded before reading any seat

**Position: R1 C · R2 D · R3 B · R4 A · R5 B+C · R6 one shape · R7 C.**

- **R1 C — inline season list, each season links to a season route.** The detail payload already
  carries `seasons`, so the title page can name every season for free. An accordion with no
  episodes inside it is a control that does nothing until a second fetch; a flat list of episodes
  makes a 20-episode season the page's body text. A compact list (season number, episode count, year)
  is the three-second answer to "what is in this series", and the route behind each row is where
  the episodes belong.
- **R2 D — one season, server-rendered on its own route.** No client island, no N calls on the
  title page, no giant `append_to_response`. A season page is the same RSC shape the title page
  already is.
- **R3 B — `seasons` joins the title payload; episodes get their own keyed cache row.** `seasons`
  is free and follows the absent-means-keep rule; it stays out of `hasDetailPayload` like
  `trailers`. Episodes change weekly for an on-air series, so they need their own TTL rather than
  the title's six hours, and they must not sit inside a payload whose freshness also decides
  whether the title refetches.
- **R4 A** on the season page: number, title, air date, runtime, overview. The page exists to be
  read; a title alone is a table of contents with no contents.
- **R5 B+C** — season 0 shown and labelled **Specials**, unaired episodes shown with their date
  and a muted treatment. No cap on season length; a long season scrolls.
- **R6 one shape** — a single-season series still gets the season list with one row, so the page
  does not fork into "series with seasons" and "series that is secretly a film".
- **R7 C — one short line under the seasons**: a request covers the whole series. The rows say
  "season" and the chip says "series"; without the line the person will read the rows as
  selectable. This clarifies lane 2, it does not reopen it.

**Cost:** one route, one component, one metadata function, one cache row convention, TV seed
fixtures (a series with two or three seasons, one special, one unaired episode), and two new
captured pages. Medium.

**Worst failure mode:** the season route becomes a second title page — duplicated chrome and a
back path that loses the person — and the gate reads "one click to see episodes" as friction for
the thing the page is for.

**What would change my mind:** if the experience seat shows the season list reads as a dead end
(no episode visible anywhere without a navigation), the fallback is the latest season rendered
inline on the title page and the route for the rest. If the risk seat shows a per-season cache
row with its own TTL is a second freshness policy nobody will maintain, then episodes stay
uncached and the route refetches — the cost is TMDB calls, not correctness.

---

### Shape seat (`plan-architect`)

> **R1 — C.** Season list renders inline from the base `/tv/{id}` payload; episodes live on their own route. A needs a client island or a `<details>` wall; D is N calls plus a page nobody scrolls.
>
> **R2 — D.** Server render of one season, on its own route. The title page stays one cached call; nothing upstream happens until a season is opened; no client island.
>
> **R3 — B.** `seasons` joins the title payload — it arrives free, and must stay **out** of `hasDetailPayload`, the `trailers` precedent, or every cached TV title mass-refetches. Episodes get their own cache scope and TTL, so a season view degrades to stale instead of blank and the seed can serve it offline.
>
> **R4 — A.** A dedicated route has the room; the overview is why you open a season. Clamp in CSS, not server-side.
>
> **R5 — B + C.** Specials last and labelled; unaired muted with their date (that's what a request will eventually deliver). No cap: thirty compact rows is a list, not a wall.
>
> **R6.** Single-season series gets one "Episodes" link, no season heading. Empty season: "TMDB lists no episodes for this season yet." Season failure reuses the title page's stale/retry shapes; stale gets one inline note in the same words, not a second banner style.
>
> **R7 — C.** One static line under the season list: requesting the series asks for every season. Chip copy and `seriesAddBody` untouched, so lane 2 stays closed.
>
> **Shape.** `seasons` on `ShelfTitle`; the title page renders a compact season list linking to `/browse/[mediaType]/[tmdbId]/season/[n]`, guarded to `tv`. Do **not** create a literal `browse/tv/` segment — in Next it shadows `[mediaType]` for every `/browse/tv/…` URL. The season page reads the cached title plus its own episode row; zero client bytes.
>
> **Cost.** One slice, roughly four atomic commits: payload field, cache scope (one small migration), season route with states, seed/capture fixture. Two new files, three touched.
>
> **Worst failure.** Episode rows outliving a title refetch — a season-9 link that was renumbered — or an attacker walking `n` to burn TMDB quota. Guard: fetch a season only if its number appears in the cached title's `seasons`.
>
> **What would change my mind.** If a second cache scope can't be seeded cheaply, D (fetch every view) wins only by extending the stub — a harness change, not a free win. If nesting under the dynamic segment fights the router or the duplicated title lookup, fall back to `?season=n` on the existing route: same server render, no new segment.

### Experience seat (`quality-gatekeeper`)

> **R1 — C (hybrid).** Seasons arrive free in the title payload, so the inline list costs no call; each row is a link to a real season route, where one season costs exactly one call. Accordion (A) needs either N calls at first paint or the client island the constraints rule out.
>
> **R2 — D.** Episodes render server-side on the season route. B picks a season for the person; C is an unjustified island.
>
> **R3 — B.** Seasons ride the existing title row; episodes get a season-keyed row at the same 6h TTL. Trap to write down: an empty season must still write a row (empty array, not a skipped write), or absent-means-keep refetches it forever.
>
> **R4 — B.** Number, title, air date, runtime. Overviews × 10 episodes is a wall; the season synopsis carries that.
>
> **R5 — B + C.** Specials shown last, labelled, excluded from any count; unaired shown muted with the date — hiding them makes a mid-run season look finished. No cap; the page scrolls.
>
> **R6.** Empty season: "TMDB doesn't list episodes for this season yet." plus back. Failure: keep the heading, one *Try again*, no dead end. Stale: reuse the existing sentence verbatim. No seasons: render nothing — no empty heading. Single season: drop the "Seasons" wrapper, one row labelled "Episodes". Never restate the count the facts line already prints.
>
> **R7 — A.** Chip untouched; one muted line under the rows: "Asking for a series requests every season."
>
> **Shape.** Seasons sit between the article and `CastRail` as compact text rows (Season N · name · episode count · year) — reference, not a competing control. Season page reuses the facts header at reduced weight, back link reads "← *Series name*", episodes at density B.
>
> **Cost.** One route, one component, one cache key path; the real bill is the seed: a TV detail payload *with* seasons plus season payloads, and the stub must answer `/3/tv/{id}/season/{n}` — today it answers only search.
>
> **Worst failure.** A seasons block that promises what the app can't keep: a row saying "10 episodes", clicked into a dead season page because the stub, the cache write, or the error state wasn't built.
>
> **What would change my mind.** If the harness can't serve the season endpoint inside the slice, R1 collapses to latest-season-inline. If capture shows the added route drifts typographically into a different product, keep it inline.
>
> **Experience thesis (8/10).** *Three-second read:* title, facts line, filled Ask chip — the seasons block never outranks them. *First-run path:* series → season row → episode list → back, four moves, no guesses, back link names the series. *Voice:* declarative and short, matching "No overview yet." and "TMDB didn't answer." — never "Select a season to view episodes." *Moment that feels good:* the air-date column running to the next muted future episode, so the show's current position is visible at a glance. *Friction to avoid:* a second Ask control on the season page, an expand/toggle, a spinner, and the season count printed twice.

### Risk seat (`security-auditor`)

> **Risk seat — lane 3, slice 3 (positions, not a plan)**
>
> - **R1: C.** The `seasons` array is already in the base `/tv/{id}` response (facts line proves the card knows counts), so an inline list costs zero new calls; a link-out keeps episodes off the title payload. Pure A (inline accordion) forces eager episode fetch — rejected.
> - **R2: D.** One season, one server render, on the season route. B still guesses "latest"; C violates the one-island rule without justification. Verified today (TMDB docs + staff forum, checked 2026-11-19): `append_to_response` is capped at **20 sub-items**, so "fetch all seasons" isn't even one call — it's chunked calls and a payload growing with every season.
> - **R3: B.** `seasons` joins the title payload via the existing absent-means-keep merge (`mergeTitlePayload` already guards `seasonCount`); episodes go in **new keyed rows**, not the title row and not a new table. One episode row poisoning the title payload is the failure to design out. Reads must validate shape like `isShelfTitle` does — an invalid row is a miss, never a render.
> - **R4: B.** Overviews are arbitrary upstream text × episode count × season length; runtime/title/date is the scan. Overview is a perception argument, and a risk surface, for later.
> - **R5: B + C.** Hiding season 0 makes a person think the list is wrong; unaired episodes muted with dates is honest data, no extra call.
> - **R6:** Reuse the `detailFor` state machine — TMDB failure serves stale and says so; fetch **error must not write an empty row** (empty-means-clear would delete good data). Season 0 visible, labelled. Single-season series: still a heading — one fewer special case.
> - **R7: A.** No selectable-looking seasons, no monitoring language near them. A note under the list (C) is acceptable **only if** capture shows a person could read scope into it.
>
> **Shape:** inline season list from the already-fetched payload, each linking to a season RSC; episodes fetched per season, cached in new keyed rows with their own TTL. **Cost:** one route, one validator, one cache read path; no deps, no island, no background job.
>
> **Worst failure mode:** a TMDB error or legitimately-empty season treated as "clear", wiping good cached episodes — stale-on-error is silent data loss on a $0/no-worker stack.
>
> **Red-team:** (1) request-scope leakage — any per-season affordance implies season-scoped monitoring; (2) unbounded `append_to_response` URLs — the 20-item cap makes chunked eager fetch worse, not better; (3) season number from the URL must be validated as an integer within `seasonCount` before it becomes a path — it's an arbitrary upstream-fetch and cache-row generator otherwise; (4) injection — React escaping covers rendering, but TMDB strings must never reach attributes or URLs un-encoded; (5) cache poisoning — validate-on-read, invalid row = miss.
>
> **What would change my mind:** capture evidence that an inline accordion (R1A) scores ≥8 without eager episode fetch, or measured behavior showing people expect episodes on the title page itself.

## 3. Critiques (round 2)

### Experience seat

> **Shape seat — objection:** R4 A asserts "the overview is why you open a season," but the person opening season 3 is usually locating an episode by name, number or date; ten clamped synopses at 375 push the air dates off the scan. "Clamp in CSS" hides mid-sentence text, which the perception copy read marks down. *Moves me only if* capture at 375 still lets the date column read as a column — then A.
> **Also:** no literal `browse/tv/` segment, and guarding `n` against the title's cached `seasons`, are adopted outright. R7 C is my A plus its sentence — lettering, not disagreement.
>
> **Risk seat — objection:** R7 A ("no note unless capture proves misread") asks evidence for something capture structurally cannot show: a person who assumes the chip means one season asks for five and never reports it. That note is cheap insurance, not an evidence-gated decision. R6's "error must not write an empty row" is correct and stronger than mine — adopted. Single-season heading: capture decides.
>
> **Evidence for 8:** title TV shots at 375/900 × light/dark with `scrollWidth === clientWidth`; seasons block below overview, above cast; the chip still the only filled control; season-page shots for populated, empty, unaired, specials-last, failure, stale; keyboard.md showing title → Ask → season rows → cast with a visible ring at each stop and back link first; zero TMDB calls on a warm title render, exactly one on first season view, zero on reload; a 500 on the season endpoint keeping the cached row; `/browse/movie/N/season/1` → 404; the exact four sentences present, no "Select/Choose", season count printed once.

### Shape seat

> **Experience seat — strongest objection:** a link is a control however it's styled, and it sits *above* CastRail in the reading flow, so a "reference" row becomes the page's primary affordance. Their worst failure (a "10 episodes" row landing on a dead page) is exactly what that placement invites. That objection lands; it half-moves me — I'd place the list below the secondary surfaces, not between article and cast. Their R4 B versus my A also stands 2–1, so I concede A→B **only if** the season page carries TMDB's season-level overview; otherwise the destination is thinner than the promise.
>
> **Risk seat — strongest objection:** "validate-on-read, invalid row = miss" treats a malformed URL as cache-miss-then-fetch, which is the quota walk they claim to close; validation must reject, not miss. Also, their "error must not write empty" guards the write path while their own empty-row rule depends on the write path being correct. It doesn't move me — it sharpens my guard.
>
> **One split for the user:** where the season list sits — before CastRail (navigational, risks reading as a control) or after it (reference, but easier to miss). That single choice decides R7's honesty more than any copy does. The single-season heading is a coin flip, not a split.

### Risk seat

> **Shape seat — strongest objection: R4 A.** CSS clamps the *visual* overflow, not the data: overview is arbitrary upstream text × episode count, and it rides in the cache row and the RSC render for every view of a 500-episode soap. The clamp hides the cost from the rubric while the payload pays it. Their guard — fetch a season only if `n` appears in the cached title's `seasons` — is exactly the URL/row-walk protection I asked for; I endorse it and adopt it as a named constraint. **Does R4 A move me? No.** B stays; A is a perception claim needing capture proof on a long season.
>
> **Experience seat — strongest objection: "an empty season must still write a row."** As stated it's one condition short of a poisoning vector: a transient TMDB failure that returns a 200 with a truncated body would write "zero episodes" and the 6h TTL would serve the lie. Empty-means-clear exists precisely so a bad write can't persist. The row may only record emptiness after a **successful** fetch — error-empty writes nothing; confirmed-empty writes a marked row. Split those two states and the refetch-forever cost they're trying to kill is real but bounded (unaired season, 6h TTL, one call). **Does it move me?** It moves R6: their "no seasons → render nothing; single season → no wrapper" is fewer states than Shape's custom heading, and states are my attack surface. I take it. R7 A I already held.
>
> **Net:** R1 C · R2 D · R3 B · R4 B · R5 B+C · R6 Experience's · R7 A. Unmoved on R4 and the write-on-error rule.

## 4. Experience thesis (final — travels into the spec)

*Three-second read:* the title, the facts line and the filled **Ask for it** chip — the seasons
block never outranks them. *First-run path:* series → season row → episode list → back, four
moves and no guesses, and the back link names the series rather than saying "Back". *Voice:*
declarative and short, matching "No overview yet." and "TMDB didn't answer just now." — never
"Select a season to view episodes." *Moment that should feel good:* the air-date column running
to the next muted future episode, so the show's current position is visible at a glance.
*Friction to avoid:* a second Ask control on the season page, an expand/toggle, a spinner, the
season count printed twice, and a seasons block that promises more than the destination keeps.

Adopted from the seats without change. The thesis is what the `perception` gate will score
against, in addition to the rubric.

## 5. Value trade-off register

| Trade | What it buys | What it costs | Who feels it | Reversible? | Position | Strongest counter-argument |
| --- | --- | --- | --- | --- | --- | --- |
| **Server render vs client island** | Zero client bytes; the page works before hydration; no second island to maintain | Episodes cannot be fetched "on open" without a navigation | Everyone who expects an accordion | Yes — an island can be added later without moving data | **Server render** (R2 D) | An accordion that expands in place is faster for a person comparing two seasons |
| **One page vs a season route** | Deep-linkable seasons; the title page stays one screen; one upstream call per view | A new surface to build, capture and gate; a back path to get right | The person two taps from an episode | Yes — a route can be folded inline later | **Season route** (R1 C) | The title page is where the decision happens; a second page splits the story |
| **`seasons` in the title payload** | Free (already in the base `/tv/{id}` response), one merge rule, no new read path | The title payload grows with the season list; must stay out of `hasDetailPayload` | Nobody directly; the cache writer | Yes — a field can be dropped from the merge | **In the title payload, out of `hasDetailPayload`** (R3 B) | A title row that changes shape for TV is a second schema under one key |
| **Episodes in their own keyed row** | A season degrades to stale instead of blank; a bad write cannot poison the title | A second key convention, a second TTL, one validator | The person opening a season during a TMDB outage | Yes — the read path is one function | **Own row, own TTL** (R3 B) | Two freshness policies where one would do; the title's 6h TTL is already coarse |
| **Overview per episode vs not** | No wall of clamped prose at 375; the air-date column stays a column | An episode cannot be judged by its synopsis without another click | The person scanning a 20-episode season | Yes — a field, a class | **No overviews; the season's own overview carries context** (R4 B) | A season page with only titles is a table of contents with no contents |
| **Specials and unaired shown** | The list is honest about the show's real shape and current position | Longer lists; "0" or "Specials" needs a label that does not read as an error | A person looking for the Christmas special | Yes — a filter | **Season 0 last and labelled; unaired muted with a date** (R5 B+C) | A specials row on a 30-season anime is noise |
| **A scope line vs silence** | Nobody reads the season rows as a season-scoped request | One more sentence on a page that already has copy | Everyone who reads the chip as "this season" | Yes — delete a line | **One factual line**, chip and arr body untouched (R7, see dissent) | Capture cannot prove the misread it prevents, so it is insurance, not evidence |

## 6. Options table

| Option | Shape | Cost | Risk | Reversible? | What it buys |
| --- | --- | --- | --- | --- | --- |
| **A — inline accordion** | Seasons as `<details>` on the title page; episodes inside | N upstream calls at first paint, or the app's second client island to fetch on open | Unbounded payload on a long series; no deep link; a long page | Yes, into C | One page, no route, no back path |
| **B — route only** | No season list on the title page; seasons exist only at `/…/season/[n]` | Lowest build cost | The route is unreachable except by typed URL — a dead surface | Yes, into C | The smallest possible title page |
| **C — hybrid (council recommendation)** | Compact season list inline from the free payload; each row links to a server-rendered season route | One route, one component, one cache row convention, TV fixtures, two new captured pages | A second surface that can drift typographically; a dead row if the season page is not built for every state | Yes — rows can be removed; the route can stay | Deep links, one call per view, zero client bytes, and the title page still answers "what is this series" |
| **D — flat inline** | Every episode of every season inline under season headings | N calls per title render; a page nobody scrolls | Unbounded render time; the longest page in the app | Yes, into C | No navigation at all |

## 7. Recommendation

**Option C**, with R4 **B** (+ the season's own overview at the top of the season page), R5
**B+C**, R6 the Experience seat's rules, and R7 one factual line. The chip and `seriesAddBody`
do not change.

Why C: `seasons` is already in the payload the title page fetches, so the list costs nothing;
episodes cost exactly one call and only when asked for; and a route is the only shape that keeps
the app server-first without either an unbounded payload (A/D) or an unreachable surface (B).

**Dissent, recorded verbatim.**

1. **R4 — Shape seat conceded conditionally:** "Their R4 B versus my A also stands 2–1, so I
   concede A→B **only if** the season page carries TMDB's season-level overview; otherwise the
   destination is thinner than the promise." The condition is accepted as a build requirement.
2. **R7 — the note is contested.** Risk: "A note under the list (C) is acceptable **only if**
   capture shows a person could read scope into it." Experience: "R7 A asks evidence for
   something capture structurally cannot show: a person who assumes the chip means one season
   asks for five and never reports it. That note is cheap insurance, not an evidence-gated
   decision." The chair takes Experience's side, because the alternative is a silent
   five-season request; the line states a fact and offers no control.
3. **Placement is the one split left open.** Shape, round 2: "where the season list sits —
   before CastRail (navigational, risks reading as a control) or after it (reference, but
   easier to miss). That single choice decides R7's honesty more than any copy does." The chair
   recommends **before CastRail**, because for a series the season list is the primary "what is
   in it" fact after the overview, and burying it under six faces makes the person scroll past
   people to find the show's structure. The counter-argument stands and the user decides.
4. **Single-season heading** — Shape: "a coin flip, not a split." Risk took Experience's
   "no wrapper, one row labelled *Episodes*", so it is decided by the seats, not the user.

**Rejected:** Option A (needs the second island or N calls), Option B (unreachable surface),
Option D (unbounded render). **Not reopened:** lane 2's chip, copy, arr body, and every
per-season monitoring idea.

## 8. Thread-split proposal

One lane, no parallel threads — the write scopes overlap in `src/server/metadata/**`. Five
atomic commits, in this order:

1. **metadata** — `seasons` parse + merge (out of `hasDetailPayload`); season cache key, TTL and
   validator; season-number rejection against the cached list; season fetch.
2. **title** — season list component, page wiring, the scope line, single-season rule.
3. **season** — the route, episode list, empty/unaired/specials/stale/error states.
4. **seed + capture** — TV detail payload with seasons, season payloads, the stub's
   `/3/tv/{id}/season/{n}`, assertions and shots.
5. **evidence + spec** — capture.md index, spec "as built", gate record.

Commit 4 depends on 1–3; 5 on 4. Nothing else may touch the cast rail, trailer or browse rails.

## 9. Decision

**Decided by the user, 2026-11-19.** Spec: [lane-3-slice-3.md](lane-3-slice-3.md).

- **Shape:** ☐ A · ☐ B · ☑ **C (hybrid)**
- **Placement:** ☐ Before CastRail · ☑ **After CastRail** — and the cast rail shrinks a little in
  the same slice (S9: cards 10 → 9.5rem at `sm`, 7.75 → 7rem below; the character line reserves
  one line instead of two). The measured constraint — six cards must still overflow at 900 and
  keep the desktop peek — is in the spec §2.
- **Episode density:** ☐ A · ☑ **B + season overview**
- **Scope line under the seasons:** ☑ **Yes, one factual line** · ☐ No line
- **Single-season series:** ☑ **No wrapper, one "Episodes" row** · ☐ Keep a heading

No seat's dissent was overturned by the decision; S2 (placement) follows the user against the
chair's recommendation, and the chair's R4 preference was already conceded in round 2.