# Lane 3, slice 2b — Rail arrows, and the trailer stays click-to-play

**Type:** follow-up slice spec
**Status:** agreed 2026-11-19
**Parent:** `.scratch/requester/lane-3-slice-2.md`
**Rubric:** `perception`, target **8**. Floor: `npm run build`, `npm test`
**Verify:** seam `verify.capture` (`npm run capture`), widths 375/900 × light/dark

## 1. Goal

A desktop visitor should not have to guess that a rail scrolls. Netflix and
Disney+ put a control at each edge; this slice adds the same affordance to every
horizontal rail in the app — the browse poster rails and the title page's cast
rail — without taking the native scroller away.

The second request, “the main trailer should be expanded by default”, was settled
the other way on 2026-11-19: the trailer stays **click-to-play**. Expanding it on
load would make every visited title request YouTube before the person presses
anything, which reverses the lazy-iframe and privacy decision in the parent spec.
No trailer code changes in this slice.

## 2. Decisions

| # | Decision | Chosen | Why |
| --- | --- | --- | --- |
| A1 | One island or one per rail | **One shared `ScrollRail` client component**, wrapping the existing native scroller | Posters stay server-rendered children; the island only measures and moves scroll, so it is one component for every rail. |
| A2 | Where the arrows live | **Overlaid at the edges, `sm` and up only** | A phone already swipes; arrows there would spend card width on a duplicate gesture. Desktop is where the clipped card needs an explicit control. |
| A3 | End states | **Disable and fade the arrow that has nowhere to go**, scrim only in the live direction | A rail at its start must not show a back arrow that does nothing, and the edge shadow should not imply hidden content. |
| A4 | Scroll distance | **One scrollport minus 64px**, smooth unless `prefers-reduced-motion` | Leaves a sliver of the next card so the rail still reads as continuing rather than as a new page. |
| A5 | Keyboard | **The region stays the tab stop; the arrows are real labelled buttons in the tab order** | The region already scrolls with arrow keys; the buttons are the pointer affordance and must still be reachable and named. Disabled buttons drop out of the tab order at the ends. |
| T1 | Trailer default | **Unchanged: closed until clicked** | User decision, 2026-11-19. Keeps the parent spec's “zero YouTube requests before open” evidence true. |

## 3. Shape

`src/components/ui/scroll-rail.tsx`, `"use client"`:

- Props: `railId`, `label`, `labelledBy`, `className`, `children`.
- Renders the same `role="region"`, `tabIndex={0}`, `data-rail`, snap and overflow
  classes the pages had, plus two buttons with `data-rail-prev`/`data-rail-next`,
  `aria-controls`, and `aria-label="Scroll <label> left|right"`.
- State is `{ scrollable, atStart, atEnd }`, synced from scroll events, a
  `ResizeObserver` on the scroller and the row, and window resize.
- Buttons and scrim are not rendered until the rail is known to overflow, so a
  short rail never shows dead controls.
- Inline SVG chevrons; no icon dependency.

`PosterRail` and `CastRail` swap their scroller `div` for `ScrollRail`; the
`ul`, card widths, snap points and heading ids stay where they were.

## 4. Evidence

Capture assertions (one run, production build, seeded fixtures):

1. At 375 the cast rail's arrows exist but compute to `display: none`; the rail
   still scrolls from its own focus with ArrowRight (existing assertion).
2. At 900 the cast rail and a browse poster rail each show both arrows, with the
   back arrow `disabled` at the start and the forward arrow enabled.
3. Clicking the cast forward arrow moves `scrollLeft > 1` and enables the back
   arrow; clicking back returns `scrollLeft` to the start.
4. Clicking a poster rail's forward arrow moves it from its current position.
5. No page overflow at the declared widths/themes (existing matrix).
6. Keyboard stop counts are unchanged at 375 because the arrows are not displayed
   there; every visible stop still shows a ring. At 900, Tab from the cast region
   lands on the forward arrow and it shows the same focus ring.

Shots:

- `title-cast-900-light.png` — the rail at rest with the forward arrow.
- `title-cast-arrows-900-light.png` — after a forward click: the back arrow is live
  and the forward arrow has disabled at the end.
- `title-cast-arrow-focus-900-light.png` — the forward arrow with its keyboard ring.
- `browse-rail-arrows-900-light.png` — a poster rail mid-scroll with both arrows live.
- The existing 375 matrix shows no arrows.

## 5. Out of scope

- Auto-advancing carousels, page dots, or a counter.
- A trailer default-open state (declined, T1).
- Arrows on the search results grid (it is a grid, not a rail).

## 6. Done when

`npm run capture` passes every assertion above in one run; the 375 and 900 title
and browse shots show the intended arrow states; the trailer remains closed on
load with zero YouTube requests; `npm run build` and `npm test` are green; and the
`perception` gate scores **8 or above**.

## 7. As built (2026-11-19)

- **The arrow labels name the rail, not the arrow.** `aria-label` is
  `Scroll Cast left` / `Scroll Popular this week right`, so a screen-reader user
  hears which row moves rather than two anonymous "previous" buttons.
- **The scrim is a sibling, not a mask.** It is `pointer-events-none`, sits under
  the button (`z-0` vs `z-10`) and fades independently at each end, so a mid-rail
  frame shows a shadow only on the side with content. It also stops above the
  caption band (`bottom-[4.5rem]`): the first gate caught the full-height version
  washing out the edge card's title and meta, which read as a disabled sibling.
  The browse shot shows both arrows live; the cast rail reaches its end in one
  click at 900, so its moved shot shows the back arrow and the forward arrow
  disabled.
- **The buttons are conditionally rendered on `scrollable`.** Before hydration
  there is no control; after measurement a rail that fits never shows one. At 375
  they are in the DOM but `display: none`, which is why the capture reads computed
  display rather than counting nodes.
- **The scroll distance leaves 64px of the next card.** With six cast cards at
  900 a forward click lands mid-card, and mandatory snap settles on a card edge;
  the back click still returns to `scrollLeft 0`.
- **`ResizeObserver` watches the scroller and the row.** A late lazy poster can
  change the row's width without a window resize; measuring only once on mount
  would leave the forward arrow disabled on a slow image.
- **The arrows are keyboard stops too.** At 900, Tab from the region lands on the
  enabled forward arrow (the disabled back arrow is skipped) and takes the global
  focus ring; the capture photographs that state. At 375 they are `display: none`
  and add no stops, so the phone keyboard pass is unchanged.

## 8. Gate

**Rubric:** `perception`. **Target:** 8. **Score:** **8/10 — Clean & Clear**. **Verdict:**
`SHIP` (2026-11-19).

The first gate scored **7/10 — REVERT** and caught a real regression: the scrim's
`inset-y-0` covered the caption band, so the edge card's title and meta washed out
on the browse rails at 900 light. The fix stops the fade above the captions
(`bottom-[4.5rem]`) and strengthens the arrow's border (`border-foreground/15`).
The same gate also caught that the keyboard-ring assertion had been added after the
last capture, so its shot did not exist; the run was re-taken and the assertion is
green.

Evidence: `npm run capture` **223 PASS / 0 FAIL**, exit 0; `npm run build` pass;
`npm test` 21 files / 213 tests pass; `npm run typecheck` pass. The re-gate
pixel-checked the edge captions ("Other Mommy", "Zack Snyder's Justice League") as
fully legible and confirmed the focus shot exists in the same run as the other
images. Delta **7 → 8 (+1)**, moved by the rubric, not the floor.

Three nits are named and not scored: the disc silhouette is faint over near-white
artwork (the chevron and shadow carry it), the fade's bottom cut leaves about 2px
of edge artwork unfaded (it reads as the card's edge), and the generated
`capture.md` index was missing the three new shots. The last is fixed in the same
change that added them.