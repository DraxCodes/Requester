# Council — shows, seasons and episodes

**Date:** 2026-11-22
**Fixed point:** `main` at `e160fa8` (lanes 1–4 shipped).
**Brief:** [lane-5-council-brief.md](./lane-5-council-brief.md), sent verbatim to all three seats.
**Convened because** new user-facing surfaces (season covers, episode pages), it crosses the
metadata/cache seam, and more than one design is credible.

## 1. Question and constraints

How should a series page present its seasons, and how should a season and an episode present
themselves, so the pages carry their own art and every episode shows a banner and a synopsis —
without extra TMDB calls, a schema change, or touching the request path?

The decisive facts: the title payload already carries every season's `poster_path`; the season
payload already carries the season poster and each episode's `still_path`/`overview`. There is no
episode route today. Season and title TTLs are 6 hours; `hasDetailPayload` excludes `seasons` on
purpose; the image proxy and its allowlist are not changing.

## 2. Proposals (one per seat, unedited)

### Shape seat — `plan-architect`

**One shape: poster-led, server-rendered, cache-shaped. Nothing new is fetched; nothing new is
stored.** Every field needed is optional on the JSON payloads already written; edits are parser +
component + seed only — no schema, no endpoint, no `hasDetailPayload` change. Old rows stay valid
and the 6 h TTL fills the art in. That is the reversibility I am buying.

**R1 — (b) wrapped poster grid.** Cards (season poster, name, "8 episodes · 2019") keep the scan
and the single-season "Episodes" label, replace rows wholesale, and stay server-rendered: no
client component, no rail, no second horizontal scroll beside the cast rail, tab order is DOM
order and 20 seasons simply make the page taller. (c) buys a client component for the same art.

**R2 — (b) season poster beside the header, series backdrop low-opacity behind it.** The season
poster is the only art TMDB *labels* as that season; the backdrop is already on the cached title.
No backdrop exists, so (c)/(d) invent one — (d) additionally borrows an episode's still to stand
for a season.

**R3 — (b) rich rows *and* `/browse/tv/{id}/season/{n}/episode/{e}`.** "Episode pages" was the
user's word. The page calls the same memoised `getSeason` once: a warm season row costs zero calls;
a cold deep link costs exactly the season page's normal one. Never two.

**R4 — synopsis on the page, not the row.** Rows keep date/runtime and gain a lazy still (art
de-sparses a list; text doesn't). The page shows the full synopsis. This is one renderer, one
missing-copy source — no clamp, no disclosure client state.

**R5 — copy:** unaired: *"Synopsis not available yet — this episode hasn't aired."* Aired, none:
*"Synopsis not available — TMDB has none for this episode."* **Rule:** force the existing single
`getSeason` call only when an **aired** episode has no overview *and* the cached row's `fetchedAt`
predates that air date. It cannot loop: a success writes `fetchedAt` past the date, making the
predicate false for good; a failure writes nothing and falls back stale, one call per visit, as
today.

**R6 —** season poster → series poster → initial card; still → typographic `S1E3` at 16:9 (a
repeated backdrop reads as a bug in a row, but is right as the one banner on the page); title
poster stays the only eager/high image; every grid card and still is lazy. Cost: 20 proxy requests
on a 20-season page, ~26 on a season page, zero TMDB calls.

**Risk:** a third art language on the season page, and the fixture is currently art-less — capture
must seed real poster/still/backdrop paths or it photographs fallbacks.

**Changes my mind:** a legal TMDB 16:9 season backdrop, or evidence that 20 poster cards at 375
push seasons past a screen of scrolling.

### Experience seat — `quality-gatekeeper`

**Proposal.**

- **R1 (b)** poster grid, wrapped, reading order = season number, Specials last; a one-season
  series keeps today's single "Episodes" link, no grid of one.
- **R2 (b)** season poster beside the header; typographic season card when it is missing
  (Specials).
- **R3 (b)** rich rows **and** the episode route, rendered from the season cache.
- **R4** clamp to two lines, no control; the whole row is the link to the episode.
- **R5** aired: "Synopsis not available." Unaired: "Not available until it airs." Refetch only when
  the cached `fetchedAt` precedes the air date — the guard self-terminates because the refetched
  payload postdates that date, so no loop exists.
- **R6** missing still → typographic `S1E3`; missing season poster → typographic card. One eager
  image per page; everything else lazy at `w185` in fixed-aspect boxes.

**Why.** The season poster is the only per-season image TMDB actually issues, so R1(b) and R2(b)
are one decision: art that means *this season*. A series backdrop repeated under twenty stills
reads as a rendering bug, and makes Specials look like a duplicate of the show. A wrapped grid
keeps every season simultaneously visible and recognisable — the scan this page exists for — where
a rail hides season 12. The row-as-link keeps the clamp honest: truncation's affordance is the
row, not twenty "more" controls inflating the tab order. Episode pages answer "episode pages"
literally and give the synopsis room.

**Cost.** Four rows of art on a 20-season page; a fourth route with its own states (episode not in
season, unaired, cache missing); two surfaces that must agree; one extra call on the first visit
after an air date.

**Risk.** Long shows become art-heavy, and a fast scroller sees unfilled boxes before lazy images
land. Accepted, mitigated by fixed aspect boxes and one eager image.

**Would change my mind.** Synopsis lag from TMDB measured in days (justifies a retry window);
evidence season posters are routinely absent for mainstream series (the grid becomes noise); a
capture where twenty lazy posters fails to hold 8.

**Thesis — perception at 8.**
- *Three-second read:* series — poster, title, facts, chip, seasons as art: "five seasons plus
  Specials, and I can ask for it." Season — its own cover beside its name. Episode — still, `S1E3`,
  name, date, runtime, synopsis.
- *Scan:* seasons read as a set, number order, Specials last, no horizontal hunt; then straight
  down the date column, synopsis second.
- *Voice:* sentence case, one sentence, names the thing not a failure. Never "error", never a TMDB
  apology over an aired episode.
- *Good moment:* opening a season and seeing its own cover; or returning after air and finding the
  synopsis there unasked.
- *Friction to avoid:* horizontal scrolling for season 12; a grid that reflows ragged between 375
  and 900; twenty "Read more"; a screen of "not available"; a stretched backdrop posing as a still.

### Risk seat — `security-auditor`

**Verdict-level position: one proposal — art from payloads already in hand, a fourth route only if
it reuses the season cache verbatim, and a recheck rule that provably terminates.**

**Abuse/exposure first.** The new `/episode/{e}` segment is the one new attack surface: a URL must
never mint a fetch. The season page already proves the season exists in the cached title *before*
calling `getSeason`; the episode page must do the same two-step — season membership first, then
episode membership in the *cached season payload* — and 404 otherwise. Worst case for a crawler
probing `/episode/999999` is one season fetch per 6 h TTL, bounded. `generateMetadata` + page must
share the per-request `cache()` memo or every episode page doubles the season call. Art paths are
untrusted strings: `poster_path`/`still_path` must pass `asPath()` ("/"-prefixed) and ride the
existing proxy; never an absolute URL. TMDB synopses are third-party text — React escaping
suffices, but nothing goes into an iframe or URL.

**R1 — (a)** rows + small poster thumb, lazy-loaded. A 20-season grid is 20 images and tab-order
churn for no new information.
**R2 — (b)** season poster beside the header, series backdrop behind. There is no season backdrop;
(d) invents one from episode 1. Missing poster → typographic season card, *not* the series poster
(mislabelling Specials is worse than plain).
**R3 — (b)** rich rows *and* the episode page, both from the season cache. The user said "episode
pages"; deep links are the point. Accepted cost: a fourth route and its capture/gate bill.
**R4 — clamp to 2 lines, no control.** Full text belongs on the episode page; the row keeps its
date scan.
**R5 — refetch only when `cachedAt < airDate ≤ today`.** A refetch stamps `cachedAt = now > airDate`,
so it cannot loop; `airDate` null or future never triggers — dates, not timestamps, so clock skew
can't flip it. Copy: unaired "Airs {date}"; aired-but-empty "Synopsis not available yet."
**R6 — nothing eager except the season header.** Missing still → nothing (the row number is the
identity). 20 seasons = 20 lazy same-origin proxy requests; acceptable, cache-benefited.

**Cost:** zero extra TMDB calls; season cache rows roughly 2× (overview + still per episode); one
route, one capture run.

**Top failure mode:** the episode page silently becoming a second season fetch per render
(metadata + page not sharing the memo) — traffic doubles and nothing visibly breaks.

**Red team:** poster_path as `//host/...`; episodes without `episode_number` rendering as unnamed
rows; refetch rule keyed on timestamps; metadata title built from episode name; overview reaching
an iframe.

**What changes my mind:** capture showing the row-plus-thumb season list scans worse than cards, or
a test proving the episode route can't hold to one fetch — then (a)-rows only and the art stays on
the season page.

## 3. Cross-critique

### Shape → the others

> **Wrong claim:** both seats' R6 — season poster → typographic card. Mine said series poster, and
> that is the weaker one: in a 20-season grid three poster-less seasons (Specials, a new season)
> would render identical copies of the poster already sitting at the top of the same page, so the
> grid shows the same image four times and identifies nothing. Repetition is not a fallback.
>
> **What changes:** drop the series-poster rung. A missing season poster becomes a typographic `S3`
> (Specials keeps its name) on the series grid *and* in the season header — one fallback grammar
> with the episode row's `S1E3`, two steps instead of three. The series poster stays what it is
> today: the title's image. Everything else stands, including stills always occupying their 16:9
> box (Risk's "nothing" collapses row rhythm).

### Experience → the others

> **SHAPE's R4 is wrong.** Synopsis only on the episode page means the season page — the surface the
> user called sparse — still cannot answer "what is this one about" for any episode, only that there
> are twenty to click. It also strands R5: if rows carry no synopsis, "not available" exists only
> one click deep, so a person scanning a season cannot tell which episodes are missing one. Twenty
> stills become twenty invitations to a page that may hold nothing.
>
> **What it changes:** I keep the two-line clamp, but move R5's copy off the rows. Rows show a
> synopsis where one exists and stay silent where none does; "Synopsis not available." appears only
> on the episode page. Silence keeps the date scan intact and stops twenty absences reading as a
> broken season. SHAPE's R6 fallback to the series poster I still reject — unchanged, and RISK is
> right about the typographic card.

### Risk → the others

> **The wrong claim is SHAPE's R5 trigger.** "Force the season call when an aired episode lacks an
> overview" keys the refetch on payload *content*, and that condition stays true for the life of any
> show TMDB never writes a synopsis for — which is common for contributor data. Termination holds
> only when the refetch *succeeds* and stamps `fetchedAt`; a failed one (stale, upstream error)
> leaves `fetchedAt` predating the air date, so every visit to that season page pays a full-price
> season call, indefinitely. My date-only rule shares the trap once; Shape's makes it permanent and
> content-driven. **What it changes in my position:** the forced-refetch branch must be suppressed
> when the last fetch ended `stale` or `unconfigured` — fall back to the 6 h TTL, not per-pageview
> retries — and the loop-proofness test must cover the failed-fetch path, not just the happy one.

**What the round changed, in one place:** the fallback is typographic everywhere (no series-poster
rung); the row keeps a two-line synopsis but never says "not available" (that copy belongs to the
episode page); and the after-air refresh is bounded even when the fetch **fails**, not only when it
succeeds.

## 4. Experience thesis (adopted)

The series page must read as **a show and its seasons as a set**: poster, title, facts, request
chip, then season covers in number order with Specials last — every season visible without a
horizontal hunt. The season page opens with *its own* cover beside its name over a dimmed series
backdrop, then a list that scans down the date column: number, still, title, date, and a two-line
synopsis where one exists. The episode page is the room the list points to: a wide still, `S1E3`,
name, date, runtime, then the whole synopsis. When TMDB has none, the episode page says *"Synopsis
not available."* in the same calm voice as the rest — no apology, no error colour — and an unaired
episode keeps its date and says the same thing. The good moment is opening a season and seeing art
that belongs to that season, or coming back after air and finding the synopsis there unasked. Avoid:
a rail that hides season 12, twenty "Read more" controls, a repeated series backdrop posing as
season art, and a screen of grey "not available" rows.

## 5. Value trade-off register

| Trade | What it buys | What it costs | Who feels it | Reversible? | Position | Strongest counter-argument |
| --- | --- | --- | --- | --- | --- | --- |
| Poster grid over rows-with-thumb | Season art is the scan, every season visible | 20 poster requests on a long show; a taller page | Viewer | Yes (component only) | **Grid** | Rows scan dates faster; but the request was art, and rows already exist one click in |
| Season poster + series backdrop | "This season" art with zero extra calls | The backdrop is the show's, not the season's | Viewer | Yes | **Poster + dimmed backdrop** | A season-only hero would be purer, but TMDB issues no season backdrop |
| Episode route from the season cache | Real episode pages, deep links, room for synopsis | A fourth route and its capture/gate bill | Viewer, reviewer | Yes (delete route) | **Route** | Rich rows alone would answer the data; the user said "episode pages" |
| Two-line synopsis in the row | The season page answers "what is this about" without a click | Density; the date scan gets a second column of text | Viewer | Yes | **Clamp, row is the link** | Shape's cleaner list; but the complaint was sparseness, and silence vs text is the fix |
| "Not available" only on the episode page | Keeps twenty absences from reading as a broken season | The row cannot tell you which episodes lack one | Viewer | Yes | **Page only** | The user asked for the sentence; it is present, one click in, where the full synopsis lives |
| Typographic fallback, not the series poster | Never repeats the show's art as a fake season cover | A season without art looks plain | Viewer | Yes | **Typographic** | The series poster is at least an image; it is also a lie about which season |
| Bounded recheck with a throttle | A synopsis can appear after air without a retry storm | One extra season call per episode-air, and a 15-min in-memory guard | Operator, TMDB quota | Yes | **Date rule + throttle** | A failed fetch makes the date rule permanent without the throttle; the risk seat proved it |

## 6. Options table

| Option | Shape | Cost | Risk | Reversible? | What it buys |
| --- | --- | --- | --- | --- | --- |
| A — art on the season page only | Rows stay text; season header + richer rows | Lowest | Series page stays text-only | Yes | Smallest diff |
| B — poster-led (adopted) | Grid, poster header, rich rows, episode route | One route; ~26 lazy images | Art-heavy long shows | Yes | Answers all three surfaces, zero extra TMDB calls |
| C — rail of seasons | Grid replaced by the existing rail | A client component | Hides season 12 | Yes | Consistency with cast/trailers |
| D — route only, plain rows | Episode pages, no art on lists | One route | Still sparse | Yes | Deep links without density |

## 7. Recommendation

**Adopt B**, amended by the cross-critique: typographic fallbacks (no series-poster rung), a
two-line row synopsis with "not available" reserved for the episode page, and an after-air recheck
bounded by a short in-memory throttle so a failed fetch cannot retry on every visit.

A is named and rejected: it leaves the series page text-only, which is the complaint. C is rejected
because a rail hides seasons. D is rejected because it keeps the sparse lists.

**Dissent recorded.** The risk seat prefers rows with a small thumb (R1a) and nothing for a missing
still; the experience and shape seats prefer the grid and a typographic box. The grid is adopted
because the user asked for cover art, and a thumb inside a row is the same image at a size that
cannot be recognised. The risk seat's R4 (clamp) and R5 date rule survive; its failure-path catch
is adopted as the throttle.

**Open question, not blocking:** TMDB often lags a synopsis by hours to days. The throttle makes a
miss cheap; if a real deployment shows multi-day lag, a short retry window (not a content-keyed
fetch) is the additive change.

## 8. Thread-split proposal

| Slice | Write scope | Depends on | Ships |
| --- | --- | --- | --- |
| 5a | `src/server/metadata/{types,tmdb}.ts`, `tests/browse.test.ts` | — | season poster, episode still/overview, the recheck predicate |
| 5b | `src/components/title/season-list.tsx`, the title page | 5a | season poster grid + typographic fallback |
| 5c | the season page, `src/app/.../episode/[episodeNumber]/page.tsx` | 5a | season header art, rich rows, the episode page |
| 5d | `scripts/{seed,capture}.mjs`, `docs/evidence/**` | 5b, 5c | real paths in the seed, assertions, shots |

One lane; the split is review scope, not parallel writers.

## 9. Decision

**Status:** decided under the user's standing instruction to continue without interruption,
2026-11-22. No open question changes an irreversible constraint.

- [x] Adopt **B**, with typographic fallbacks, the row clamp, and the throttled recheck.
- [ ] Adopt A (season page only).
- [ ] Adopt C (rail).
- [ ] Amend.

**Decided by:** the chair, under the user's delegation **on:** 2026-11-22.