# 02 — Design pass: shell, empty state, seed and capture

**Type:** task
**Status:** resolved 2026-11-18 — `e6fbb51`, scored **8/10** on `perception`, SHIP
**Origin:** task 1 gate (`quality-gatekeeper`, `perception` rubric, baseline **7/10**)
**Spec:** `../spec.md` task 2

## Outcome

All four flaws closed, verified by `npm run capture` (18/18 assertions, one recorded command) rather than
by assertion. The empty state, the busy and zero-result states, the 375 header and the verify matrix are
all captured in `docs/evidence/` and committed.

Two edges the gate named on the way to a 9, carried into task 3:

- `(app)/error.tsx` exists but has **no rendered capture** in either theme or width.
- `keyboard.md` covers the shelf only; the setup and sign-in screens — the "three screens,
  keyboard-navigable" claim in spec §5 item 16 — have no recorded tab order.

Neither is on the empty-state main path, which is why they cost a point rather than a revert.

## Why this exists

Task 1 shipped as a foundation and the gate scored the artifact 7/10. It attributed **no
flaw to task 1's own scope** — container posture, the setup-token flow, the sign-up refusal
and the layout guard all probed clean. The four flaws below are the gap between 7 and 8, and
every one of them is work task 1 explicitly deferred by design.

The 7 is a baseline, not a pass. This ticket closes by re-scoring at 8 or above against the
same rubric, with the floor green.

## The four flaws, in the order the gate ranked them

### 1. Coming-soon copy on a shipped surface
"This page is the shelf they land on" / "Browsing, upcoming releases and requests arrive in
the next milestones." under the search field, at both widths and both themes.

The rubric's level 8 bans placeholder and coming-soon copy on a shipped surface. Write the
second-person empty-state copy the spec's experience thesis specifies instead. The line has
to do real work: tell the reader what to do next, not what is missing from the product.

**Where:** `src/app/(app)/page.tsx`
**Done when:** no sentence in the empty state describes unbuilt functionality, and the copy
addresses the reader directly.

### 2. The verify matrix is half-run
Only `shelf-375-dark.png` and `shelf-900-light.png` exist, from an ad-hoc script. `verify.seed`
and `verify.capture` are still `""` in `.opencode/workflow.json`, so no capture is
reproducible by a recorded command.

This is the flaw that undermines every future score: a perception score taken from
hand-picked screenshots is not evidence.

**Where:** `scripts/seed.mjs`, `scripts/capture.mjs`, `.opencode/workflow.json` `verify.*`
**Done when:** the seam's `verify.seed` and `verify.capture` are filled in, and running them
produces all four combinations — 375 and 900, light and dark.

### 3. No keyboard, focus or busy evidence
No focus ring, disabled or pending state was ever observed on the search input, the Search
button or Sign out. Static screenshots cannot show them.

**Where:** the shell and empty state
**Done when:** a keyboard pass is run and recorded, with visible focus on every interactive
element and a busy state while a search is in flight.

### 4. Signed-in identity disappears at 375
At 900 the header reads "Joel  Sign out". At 375 it reads only "Sign out" — a phone user
cannot tell which family account they are in. Styling hides the name, so nothing is lost,
but the shell should not drop the one piece of context a shared device needs.

**Where:** `src/app/(app)/layout.tsx`
**Done when:** identity is present and legible at 375 without crowding the header.

## Not to be lost from task 1

- `.scratch/requester/verify-setup.mjs` is deleted; `scripts/capture.mjs` must still prove the
  same first-run path (bad token keeps typed values, setup closes, guard redirects).
- `data-theme` is set on `<html>`; the capture script must flip it rather than the OS.