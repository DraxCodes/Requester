# 03 — Gate follow-ups: the 7/10 ceiling on the poster wall

**Type:** task
**Status:** open — filed 2026-11-18, task 3 shipped at **7/10** on `perception` (target 8, STOP)
**Origin:** task 3 gate, three scores at 7 (baseline, after the six-flaw pass, and the conformance
score of the shipped tree) — `quality-gatekeeper`, `perception` rubric
**Spec:** `../spec.md` task 3 · **ADR:** `../../docs/adr/0003-metadata-and-image-proxy.md`

## Why this exists

Task 3 closed six gate flaws and four evidence gaps, and the loop still stopped at 7 because one of
level 8's own observable traits stays false on the primary surface: *"nothing overflows or clips at a
declared width or theme"*. The gate's verdict was **STOP**, not REVERT — nothing regressed, and the
stall clause is what applied.

These are the flaws the final scorecard named, in its order. None blocks the request flow, and none
is a security finding: the audit passed all six claims and its two open low findings are recorded as
accepted risks in ADR 0003.

## 1. Poster captions share no baseline

Every card's title block is one line high, so a title that wraps pushes its own `2021 · Film` down
while its neighbours stay put. At 375 both themes that is 6 of 8 rows ("Spider-Man: No Way / Home"
sits ~13 px low in row 1); at 900 both themes it is row 3 ("Shang-Chi and the / Legend of the Ten
Rings").

This is the gate's top remaining flaw and the largest area of the product.

**Where:** `src/components/poster/poster-card.tsx`, `src/app/(app)/page.tsx`
**Done when:** the title occupies a fixed two-line block and `year · type` is pinned to the card's
bottom edge, so the meta row aligns across every row at 375 and 900 in both themes — visible in
`shelf-*.png`.

## 2. The account name is clipped, and looks like a link but is not

At 375 both themes the header shows `Alexandra …` while the adjacent `Settings` and `Sign out` show
in full; at 900 the name is the same size, weight and colour as those two live links but is static.

**Where:** `src/app/(app)/layout.tsx`
**Done when:** the name is legible at 375 (or deliberately absent there, with the account still
identifiable another way), and it no longer reads as a sibling of two controls that respond.

## 3. One promise, three tellings; one state, two names

`/settings`, any width: the page subtitle says "Keys are encrypted before they are stored…", then
each of the two integration cards repeats "Stored encrypted. Only the last four characters are shown."
The same empty state is "Current key not set" in the TMDB card and "Saved key not set" in the two
integration cards.

**Where:** `src/app/(app)/settings/page.tsx`, `settings-form.tsx`
**Done when:** the encryption promise appears once, and the empty-key state has one name.

## 4. Nit: the setup-token placeholder clips at 375

`/setup` at 375 both themes cuts "Paste the token from your container loc…" mid-word. The helper line
below recovers the meaning, so this is a nit, not a blocker.

**Where:** `src/app/setup/setup-form.tsx`

## Carried from task 3's evidence, not scored by this gate

- **No live TMDB metadata fetch** has ever run: there is no credential on this machine. The poster
  bytes are real and come through the proxy, so the image path is proved end to end; the *metadata*
  path is proved only against a stubbed transport. `TMDB_API_KEY` (or a key saved in Settings) plus
  one `npm run capture` would close it.
- **`docker compose up` with a live key** has not been run, so the container's half of task 3's
  evidence item is unverified.

Neither is a UI flaw; both are evidence debt that the next task can pay in one sitting.