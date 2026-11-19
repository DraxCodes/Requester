# Lane 3, slice 2 — Title-page cast and trailer

**Type:** lane slice spec
**Status:** draft, agreed 2026-11-19
**Parent:** `.scratch/requester/lane-3-rails.md` (slice 1) and the lane-3 handoff
**Rubric:** `perception`, target **8**. Floor: `npm run build`, `npm test`
**Verify:** seam `verify.capture` (`npm run capture`), widths 375/900 × light/dark

## 1. Goal

Give a title page the two things the facts line cannot: who is in it, and what it
looks like in motion.

Today the page names three cast members in a comma-separated sentence under the
genres ([page.tsx:242](../../../src/app/(app)/browse/%5BmediaType%5D/%5BtmdbId%5D/page.tsx#L242))
and has no video at all. After this slice, below the article, the page carries:

1. a **Cast** rail — six photo cards, each with name and character, initials when an
   actor has no `profile_path`;
2. a **Trailer** control — a native `<details>` disclosure whose open state shows an
   inline `youtube-nocookie` player. One playable video opens directly; several are
   offered as one disclosure each, and only one can be open at a time.

A title with no cast renders no cast rail. A title with no playable YouTube video
renders no trailer control — never a disabled one.

## 2. Decisions

Settled with the user on 2026-11-19; the first three were fixed by the slice-1
handoff, the last two in this session.

| # | Decision | Chosen | Why (one line) |
| --- | --- | --- | --- |
| T1 | Cast shape | **A photo rail of six cards**, initials fallback for a missing photo | The existing "With …" sentence is a list pretending to be prose; a rail is the house pattern and a face is the reason to scan a cast. |
| T2 | Trailer shape | **Inline lazy `<details>` + `youtube-nocookie` iframe**, no modal, no client island | The user rejected a modal; a disclosure is the smallest control that can hold a player, and it stays in the page's own flow. |
| T3 | Slice order | **One slice, cast first, trailer second** | They share one detail payload and one capture run; ordering keeps a split possible. |
| T4 | Several videos | **One `<details>` per video**, summaries named from TMDB, sharing `name="trailer"` so opening one closes the other | Every official trailer is playable in one click, one player is visible at a time, and it needs no JavaScript. A single video gets one **Watch the trailer** disclosure. |
| T5 | Video selection | **Up to three playable YouTube videos**: official first, then `Trailer` → `Teaser` → `Clip`, then resolution descending | A title may have trailers, teasers and clips; this keeps the panel to the film's own promotion without hiding a second trailer. |

`Featurette`, `Behind the Scenes`, `Bloopers` and every other type are dropped:
they are not trailers, and under a cap of three they would push a teaser out.

## 3. Data

### 3.1 Detail payload

`fetchTitleDetail` gains `videos`:

```ts
append_to_response: "credits,external_ids,videos"
```

No migration: the parsed list is one more field in the existing `media_cache`
payload, exactly as `cast` is.

`ShelfTitle` gains:

```ts
trailers?: Trailer[];

export type Trailer = {
  /** The public YouTube id. Not a secret. */
  key: string;
  /** TMDB's own label, e.g. "Official Trailer". */
  name: string;
  type: "Trailer" | "Teaser" | "Clip";
};
```

`CastMember` gains `profilePath?: string | null` (optional because a payload cached
before this slice has no such field; the component treats absent as null).

### 3.2 Parsing rules

`parseTitleDetail` maps `videos.results` through these gates, in order:

1. `site` is **YouTube** (case-insensitive). Anything else is dropped.
2. `key` matches `/^[A-Za-z0-9_-]{11}$/`. This is the security boundary: the key is
   interpolated into an iframe URL, so no other character may reach it. A malformed
   key is dropped, not escaped.
3. `type` is one of `Trailer`, `Teaser`, `Clip`; anything else is dropped.
4. `official` sorts first; non-official videos are kept only as fill under the cap.
5. Sort by **official desc**, then type priority, then `size` desc (TMDB's 2160 …
   360). JavaScript's sort is stable, so equal videos keep TMDB's order.
6. `slice(0, 3)`.

`name` is `asString(video.name)`; when it is missing, the type is the name
(`"Trailer"`, `"Teaser"`, `"Clip"`). Names are TMDB's, never invented.

**Absent vs empty.** If `videos` is absent from the payload, the parser returns
`undefined` and the cache merge keeps what it had. If `videos.results` exists and
is empty, the parser returns `[]` — a definitive "this title has no video", which
clears an older list. This is the same rule `genres` already follows.

**Freshness.** `trailers` is **not** added to `hasDetailPayload`. A title cached in
the six hours before this ships keeps its page and gains trailers on the next TTL
refresh or force; adding it would refetch every cached title once for a control the
TTL is already about to deliver. This follows the `externalIds` precedent.

## 4. Cast rail

`src/components/title/cast-rail.tsx`, server-rendered.

- Heading **Cast** (`h2`, id `rail-cast`), then a focusable scroller:
  `role="region"`, `aria-labelledby="rail-cast"`, `tabIndex={0}`, `data-rail="cast"`,
  `snap-x snap-mandatory overflow-x-auto`.
- Cards: `w-[7.75rem]` below `sm`, `w-[10rem]` from `sm` up; `aspect-[4/5]` photo
  with `object-cover`. Six cards overflow the rail at 375 and at the page's
  `max-w-5xl` content width, so the region always has something to scroll.
- `src` is the existing proxy: `w185` at 1x, `h632` at 2x (a profile size TMDB
  documents; `h632` is added to the proxy's allowlist). Both are real TMDB bytes
  through `/api/img/t/p/…`.
- Photo `alt=""`: the caption names the person, and a duplicated alt is noise for a
  screen reader. The caption is `name` (`h3`, two lines reserved) and `character`
  (two lines reserved, muted), so every card's meta row sits on one baseline.
- Fallback: no photo → a 4:5 `bg-elevated` panel with the person's initials
  (`Tom Holland` → `TH`), `aria-hidden`. It occupies the same box as a photo.
- Not links: there is no person page, and a link that goes nowhere is worse than a
  caption. The rail region is the tab stop; the cards are not.

The old "With …" paragraph is deleted rather than kept above the rail: the rail
already names every one of those people, and a comma list beside a photo rail is
the same fact twice.

## 5. Trailer block

`src/components/title/trailer-section.tsx`, server-rendered, below the cast rail.

**One video.** No section heading. One `<details>` whose summary reads **Watch the
trailer**; opening it reveals the 16:9 player.

**More than one.** An `h2` reading **Trailers**, then one `<details>` per video in
the parsed order. Each summary is TMDB's `name` (`Official Trailer`, `Official
Teaser Trailer`, …). All of them share `name="trailer"`, so opening one closes the
other — one player visible at a time, with no JavaScript.

Every disclosure:

```tsx
<details name="trailer" className="group …">
  <summary className="… list-none [&::-webkit-details-marker]:hidden">
    <span>{label}</span>
    <span aria-hidden="true" className="… group-open:rotate-180">▾</span>
  </summary>
  <div className="border-t border-border p-3">
    <div className="relative aspect-video overflow-hidden rounded-[…] bg-black">
      <iframe
        src={`https://www.youtube-nocookie.com/embed/${key}`}
        title={label}
        loading="lazy"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        className="absolute inset-0 h-full w-full"
      />
    </div>
  </div>
</details>
```

**Lazy, not mounted.** Without a client island the element cannot be added on
open; the honest claim is that the browser does not **fetch** it until the
disclosure opens. `loading="lazy"` inside a closed `<details>` is what defers it;
the capture proves the claim with request events, not with a DOM count. If the
run shows YouTube requests before the first open, the fallback is to render the
`<iframe>` only for the first video and give the others outbound links — but that
is a shape change, and it returns to the user before it is taken.

**One player visible, not unloaded.** Closing a `<details>` hides its iframe; it
does not stop playback. A person who plays one trailer and opens another stops the
first with YouTube's own controls. A true unload needs a client island, which T2
forbids; this is recorded as a risk, not hidden.

**No CSP change.** The app has no `headers`/CSP today, so the embed is the first
third-party frame rather than a break of an existing policy. Tightening to
`frame-src https://www.youtube-nocookie.com` is a separate, app-wide change and is
out of scope. The key regex is the boundary that keeps the embed URL fixed to one
video id.

## 6. What changes, file by file

| File | Change |
| --- | --- |
| `src/server/metadata/types.ts` | `Trailer`; `ShelfTitle.trailers`; `CastMember.profilePath` |
| `src/server/metadata/tmdb.ts` | `videos` in `append_to_response`; `toTrailer` filter/sort/cap; `profile_path` in the cast map |
| `src/server/metadata/cache.ts` | merge `trailers` with the same absent-means-keep rule |
| `src/lib/poster.ts` | add `h632` to the proxy allowlist (profile 2x) |
| `src/components/title/cast-rail.tsx` *(new)* | the six-card photo rail |
| `src/components/title/trailer-section.tsx` *(new)* | the disclosures and the player |
| `src/app/(app)/browse/[mediaType]/[tmdbId]/page.tsx` | delete the "With …" paragraph; render cast then trailer below the article |
| `scripts/seed.mjs` | six cast members with five real profile paths and one deliberate fallback; three trailers on Spider-Man, one on Encanto, none on Dune |
| `scripts/capture.mjs` | §7 |
| `tests/browse.test.ts` | parser, ordering, cap, merge, `append_to_response` |
| `tests/image-proxy.test.ts` | `h632` accepted |
| `docs/notes/capture-harness.md` | evidence list and the lazy-iframe trap |

## 7. Evidence

Assertions before pixels, as the slice-1 harness established.

**Data / unit:**

1. `parseTitleDetail` keeps only YouTube videos with an 11-character key and a
   Trailer/Teaser/Clip type; drops a foreign site, a malformed key, a Featurette.
2. Ordering is official first, then Trailer → Teaser → Clip, then size descending;
   the fourth playable video is dropped by the cap.
3. `videos` absent → `undefined` (keep); `videos.results: []` → `[]` (clear);
   `trailers` survives a later payload that omits `videos`.
4. `profile_path` is parsed to `profilePath`, absent → null.
5. The detail request asks for `credits,external_ids,videos`.

**Capture (one run, production build, seeded fixtures):**

6. The Spider-Man title page shows a **Cast** region with exactly six cards, each
   in a 4:5 box within 0.01; five cards have an `/api/img/` photo, one shows
   initials and no `<img>`.
7. The cast rail overflows its scrollport at 375 and 900, and its focusable region
   takes ArrowRight (`scrollLeft > 0`).
8. The trailer section lists exactly three disclosures in order (Official Trailer,
   Official Teaser Trailer, First 10 Minutes), all sharing `name="trailer"`, and
   **zero requests to `youtube-nocookie.com` before any of them opens**.
9. Opening the first disclosure makes exactly one iframe visible with
   `src="https://www.youtube-nocookie.com/embed/JfVOs4VSpmA"` and produces a
   request to that host; the open state is photographed.
10. Opening the second disclosure closes the first (`open` flags are exclusive) and
    shows the second key.
11. Encanto (one parsed video) renders one **Watch the trailer** disclosure and no
    section heading; opening it shows its own key.
12. Dune (no videos) renders no trailer control and no iframe.
13. The title keyboard pass includes the cast region and every summary as stops,
    each with a focus ring; the stop count floor still holds.
14. No console errors on the normal path, ignoring the third-party player's own
    frame messages (filtered by URL, never by text).

**Shots** (in `docs/evidence/`):

- `title-{375,900}-{light,dark}` — existing matrix, now with the cast rail and the
  three closed disclosures (same names; new content).
- `title-cast-375-dark.png`, `title-cast-900-light.png` — the cast rail close up.
- `title-cast-fallback-375-dark.png`, `title-cast-fallback-900-light.png` — the
  initials fallback at the rail's end.
- `title-trailers-375-dark.png`, `title-trailers-900-light.png` — three closed
  disclosures.
- `title-trailer-open-375-dark.png`, `title-trailer-open-900-light.png` — the first
  player open.
- `title-trailer-second-375-dark.png` — the second open and the first closed.
- `title-trailer-single-375-dark.png` — Encanto's single control.
- `title-no-trailer-375-dark.png` — Dune, no control.

The run must stay green end to end; `npm run capture` fails on the first red
assertion.

## 8. Risks, and what would refute this

- **A hidden iframe is not an unloaded iframe.** `name="trailer"` makes one player
  *visible*; it does not stop the other. If the gate hears a player still talking
  after a second is opened, the honest fix is an explicit "Stop the player" note or
  a client island — either is a shape change, not a CSS patch.
- **YouTube's own console noise** can fail the "no console errors" check. Filtering
  by the third-party origin is honest; filtering by message text would hide app
  errors that mention the same words.
- **A real network dependency in the capture.** The player only paints if YouTube
  answers. The assertions do not require the player's pixels (only the request and
  the `src`), and the shots record whatever the player painted; if the environment
  cannot reach YouTube, the open-state shot will be a black box and the gate should
  read the control, not the player.
- **A rail of people is not a wall of posters.** Six faces at 4:5 are shorter than
  six posters; if the gate reads the cast as decoration rather than information,
  the answer is larger faces, not more of them.
- **The first third-party frame** is a privacy and CSP question the app has not had
  before. `youtube-nocookie` and `loading="lazy"` are the mitigations; a real
  `frame-src` policy is deferred with a named follow-up.

## 9. Out of scope

- Person pages, cast filmography, crew, guest stars, seasons and episodes (slice 3),
  the settings admin panel (slice 4).
- Any client island: no modal, no player state, no "stop" button of our own.
- An app-wide CSP/`frame-src` header; autoplay; YouTube Data API; video thumbnails
  fetched before the player opens.
- Changes to the browse rails, filter, request chip, `/requests`, or the arr path.
- The two browse nits recorded in slice 1 §12 (the hard-coded back link, the
  doubled failure note) unless this slice happens to touch those lines.

## 10. Done when

A title page at 375 and 900 in both themes shows the six-card cast rail with one
initials fallback, the trailer disclosures (three, one, or none by title), and no
page overflow or layout shift; no YouTube request happens before a disclosure
opens; opening a second disclosure closes the first; the keyboard pass reaches the
cast region and every summary with a ring; `npm run build` and `npm test` are
green; `npm run capture` passes every assertion in one run and writes the shots
above; `/code-review` is clean; and the `perception` gate scores **8 or above** on
those images.

## 11. As built (2026-11-19)

Built as decided, with these corrections and details worth knowing before slice 3:

- **The rail's scroller is the snap container, not the inner list.** `w-max` on the
  `ul` is what lets six cards overflow, so `snap-x snap-mandatory` lives on
  `[data-rail="cast"]` and `snap-start` on each card — the same correction slice 1
  made to the browse rails. The region is the only tab stop; the cards are not.
- **`h632` joins the shared `POSTER_SIZES` list.** The image proxy and `posterUrl`
  read one allowlist, so profile 2x needed no route change beyond the list entry.
  `posterUrl(profilePath, "h632")` is now covered both by the parser and by the
  route's “never opens a socket” test.
- **Absent `videos` and `videos: {}` both mean “keep”.** `toTrailers` returns
  `undefined` unless `results` is an array; an empty array returns `[]` and clears
  the cache. This is the same absent-vs-empty split `genres` uses, and the merge
  follows `cast` rather than `externalIds` — the field is real page content, it is
  simply not part of `hasDetailPayload`.
- **Three videos were seeded, but the page cap is three in the parser.** The seed
  fixture asserts the multi-video shape; a fourth playable video is dropped in
  `toTrailers`, tested at the unit level rather than by a fourth disclosure.
- **The trailer waits are request waits, and the screenshot pause is not an assertion.**
  The first open waits for the `embed/` request *and* the `i.ytimg.com` poster; the
  short pause after the poster is only for compositing. The earlier draft's comment
  (“a fixed sleep would prove only that time passed”) contradicted that pause, so it
  now says what each wait is for.
- **The keyboard pass records `data-rail`.** A region named by `aria-labelledby`
  reads as “Cast + every card” through `textContent`, so the stop record carries the
  rail's data attribute and the assertion names the rail directly. The title page
  records 9 stops: the cast region and all three summaries among them, each ringed.
- **The 900 pass asserts, not only photographs.** The wide shot re-checks all six
  4:5 boxes, the rail overflow and the shared caption baseline, and the open shot
  re-checks “one player, first key” after waiting on the embed request. A picture
  alone would not catch a desktop-only regression.
- **The player paints, but the assertion does not require its pixels.** YouTube is
  reachable in this environment and both open shots show the poster frame. The
  assertions still cite the request and the `src`, so a run without YouTube would
  fail only the picture, not the gate's claim.

## 12. Gate

**Rubric:** `perception`. **Target:** 8. **Score:** **8/10 — Clean & Clear**. **Verdict:**
`SHIP` (2026-11-19).

Evidence: one `npm run capture` on the standalone build, **216 PASS / 0 FAIL**, exit 0;
`keyboard.md` records 9/9 ringed stops on the title page, including the cast region and
all three summaries, and 100% on every other screen. Cast: six 4:5 boxes, five
`/api/img/` photos, one initials fallback, one caption baseline at both widths. Trailer:
zero `youtube-nocookie` requests before opening, one player open at a time, correct
single and none states. Floor: `npm run build` pass, `npm test` 21 files / 213 tests
pass, `npm run typecheck` pass, capture exit 0.

The gate named three nits, none on the primary path, and kept the score at 8:

1. **Escape does not collapse an open disclosure.** Native `<details>` closes on
   Enter/Space on the focused summary, so recovery is one action, but the rubric's
   keyboard probe asks Escape to close what it opened.
2. **The initials fallback is faint** (about 2.4:1 dark, 1.9:1 light). It is
   `aria-hidden` and the caption names the person, so it reads as a watermark rather
   than a missing image.
3. **At 900 the sixth card is fully outside the scrollport.** The sliced fifth card is
   the only hint; that is the slice-1 house rail pattern, not new here.

The first is the only one a user could act on without trying Escape; the next slice
that touches a rail should decide whether to add a count beside the Cast heading.

**Code review.** Two read-only review passes ran on the slice diff before the gate.
They found: the first 900-state shots had no assertions behind them; only the first
card's aspect was checked; the photo `src`s were counted but not verified; the cast
region and summaries were absent from the keyboard assertions; `h632` was untested on
the `tmdbImageUrl` allowlist; and an open-player comment contradicted a later fixed
pause. All were fixed before the gate run, and the new assertions are the ones listed
above. Three suggestions were deliberately not taken because they duplicate the
house pattern or are cosmetic refactors: extracting the shared rail shell/card meta,
replacing the repeated `single` boolean, and merging the 375/900 screenshot sequence.
No unresolved blocking finding remains.