# 03 — Gate follow-ups: the 7/10 ceiling on the poster wall

**Type:** task
**Status:** closed — 2026-11-18, re-scored **8/10** on `perception` (target 8, SHIP); filed
2026-11-18 after task 3 shipped at 7/10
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

## Carried from task 3's evidence — both paid on 2026-11-18

- **No live TMDB metadata fetch** had ever run: there was no credential on this machine. The poster
  bytes were real and came through the proxy, so the image path was proved end to end; the *metadata*
  path was proved only against a stubbed transport.
- **`docker compose up` with a live key** had not been run, so the container's half of task 3's
  evidence item was unverified.

This section originally said "`TMDB_API_KEY` plus one `npm run capture` would close it". That was
wrong: `capture.mjs` asserts *"/ while unconfigured redirects to /setup"* and photographs the empty
state before seeding fixtures, so a live credential would break its first assertion. The live proof
had to be its own run. Both halves are now closed in
[docs/evidence/live-tmdb.md](../../docs/evidence/live-tmdb.md): a real compose stack on `:3010`,
setup through the container's own form, the key saved through `/settings`, and 11/11 assertions
including 20 posters from TMDB trending, 19 of them confirmed non-fixture titles.

## Comments

### 2026-11-18 — closed, 7 → 8 on `perception`

All four were closed in one pass and the surface re-scored **8/10 (Clean & Clear)**, target 8,
verdict **SHIP**. The gate checked each claim against the pixels, not the diff:

1. **Captions.** `poster-card.tsx` is a flex-column cell; the title is a fixed two-line block
   (`line-clamp-2 min-h-[2lh]`) and `year · type` is pinned to the cell's bottom edge with
   `mt-auto`. The gate measured one y per row: at 375 → 681, 1015, 1348, 1682, 2016, 2350, 2683,
   3017; at 900 → row 3 at 1455 in all four columns beside the wrapped "Shang-Chi…" title.
2. **Account name.** The full name never fit: 129px at `text-sm` (111px at `text-xs`) against
   77px of room beside Settings and Sign out at 375 — which is why it used to clip.
   `(app)/layout.tsx` shows the first name below `sm` and the whole name from `sm` up, one size
   down and a weight heavier than the two controls, with the full name in `title` and an
   `sr-only` copy. The gate read it as identity, not a third control, at both widths.
3. **Copy.** One encryption statement, in the `/settings` subtitle; both per-card hints and
   their `aria-describedby` are gone; all three cards say "Current key". The shelf's empty
   notice lost the duplicate masking sentence.
4. **Setup.** The token field's placeholder is removed — it clipped at 375 and repeated what the
   label and the hint below it already say.

**Evidence.** `npm run capture` went from 50 to **54** assertions, three of them measurements
rather than descriptions: caption baseline per row at 375 and at 900 (0px spread), the account
name's `title` and clipping state, and the `/settings` copy counts (1 mention of "encrypted";
3 "Current key", 0 "Saved key"). See `docs/evidence/capture.md`,
`shelf|settings|setup-{375,900}-{dark,light}.png` and `keyboard.md` (5/5 and 16/16 stops ringed).
Floor: `npm test` 129/129 · `npm run build` exit 0 · `npm run capture` 54/54 · `tsc --noEmit`
clean · `base check .` clean (61 files) · `base doctor .` no errors.

**Not run (paid later the same day — see the comment below):** a live TMDB metadata fetch and
`docker compose up` against a live key. Both needed a credential this machine did not have then.

**Named, left open — each below the bar, none actionable now:**

- `/setup` says "After this, accounts are created from the admin panel", and no admin panel
  ships yet. Reword when lane 3 lands.
- The empty shelf's dashed callout is 566px inside an 810px column at 900, while it is full
  width at 375 — intentional measure, but width-dependent.
- No screenshot captures a hover state; focus, disabled, busy and saved are all proven. Adding
  a hover assertion to the capture is how to close it.

### 2026-11-18 — the task 3 evidence debt is paid

A TMDB v4 read access token was entered through the Settings screen on a real compose stack (the
`compose.yaml` service on host port 3010 with a throwaway volume, so `:3000` and the host database
were untouched during the run). The wall then rendered that day's `/trending/all/week`:
**20 posters, 20/20 loaded through `/api/img`, 0 of them from `SHELF_FIXTURES`**, `shelf` and 20
`media_cache` rows written, the credential 361 bytes of ciphertext in `app_setting`, and no
plaintext in the database file, its WAL or the container log. 12/12 assertions from
[scripts/live-tmdb.mjs](../../scripts/live-tmdb.mjs), with the run log, three screenshots and the
container posture all recorded in [docs/evidence/live-tmdb.md](../../docs/evidence/live-tmdb.md).

Separately, and not part of that evidence set: the live dev view on `:3001` was given the same
credential through the same Settings form, so it now carries a real TMDB shelf rather than an empty
state. That observation has no committed screenshot behind it.

**Still open, named rather than implied:** the live run has no `verify.capture` integration (it runs by
hand through `scripts/live-tmdb.mjs`), its shots are dark-theme only, and no connection test has run
against a real Radarr or Sonarr. The detail lives in
[live-tmdb.md](../../docs/evidence/live-tmdb.md) → "Not covered"; this issue does not restate it.