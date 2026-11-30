# Lane 11 — title discovery rails

A title page ends with three rails: **More like this**, **More with <lead actor>** and
**More from <director or creator>**. The work sits on lane 1's metadata seam; lane 3's card
and rail components render it.

## Decisions

| # | Decision | Chosen | Why |
| --- | --- | --- | --- |
| T1 | Layout | **Three stacked rails**, not a selector | No client island, each rail loads and goes stale independently, and all three are visible without a tap. The page gets longer; the existing rail pattern is unchanged. |
| T2 | "Similar" source | **`/{movie,tv}/{id}/similar`** | TMDB's own similar list. The page filters the current title out before drawing. |
| T3 | Actor source | **The top-billed cast member's `/person/{id}/combined_credits`, `cast` lens** | One call covers films and series. Cast entries are sorted by popularity and de-duplicated by `(mediaType, tmdbId)`. |
| T4 | Director source | **Film: first `credits.crew` `Director`; series: first `created_by`** | A film has one stable director credit; a series has many episode directors and one creator, so the creator is the honest "same director" for TV. The label is **More from <name>** for both. |
| T5 | Caching | **Ordinary `shelf` snapshots behind parameterised row ids** | `similar:<kind>:<id>` and `person:<id>:cast|crew` reuse the 6-hour TTL, stale-on-error fallback and one-call-per-row behaviour. No schema change and no second cache table. |
| T6 | Empty rails | **Drop the rail, not the heading** | TMDB's similar list and a person's credits can both be empty after the current title is filtered out. An empty heading beside the page's subject reads as a broken feature. |
| T7 | Cast id | **Parsed into `CastMember.id`, optional** | A cached cast list from before this lane has no ids. A detail payload with cast but no ids or no director/creator is refetched once; partially synthetic rows stay fresh (the same rule `external_ids` follows). |

## Evidence

- `title-rails-375-dark.png`, `title-rails-900-light.png` — the three rails on
  `/browse/movie/634649`.
- Capture assertions: the three headings name the lead and director; every rail draws cards;
  no rail links back to the page it is on; a series page follows its creator.
- Fixtures: `TITLE_RAIL_FIXTURES` in `scripts/seed.mjs`; six row snapshots, so the capture
  exercises the real cached-row path without a live TMDB key.
- Unit tests: `tests/browse.test.ts` — row specs, cast/crew lenses, parser ids, label
  building, current-title filtering, empty-rail drop.

No migration: the rails are rows in the existing `shelf` table.