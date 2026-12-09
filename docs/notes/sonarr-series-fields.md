# Sizing a series: the fields Sonarr actually gives you

**Written against:** 2026-12-09 — Sonarr v3 API as this app already reads it. File:
`src/server/capacity/series.ts` and its caller in `src/server/capacity/index.ts`.

## What is where

| Number | Field | Notes |
| --- | --- | --- |
| Episode length | `series.runtime` | Minutes. The only per-episode length Sonarr publishes. |
| Bytes on disk | `series.statistics.sizeOnDisk` | Whole show, all files. |
| Files on disk | `series.statistics.episodeFileCount` | The same field `readSeries` already trusts for "every episode has a file". |
| Announced episodes | lookup `seasons[].statistics.totalEpisodeCount` | Only a *lookup* result carries per-season counts. |
| Aired episodes | `seasons[].statistics.episodeCount` | Fallback when nothing is announced. |

## Two traps

1. **`statistics` is not always present.** The repo already records this in
   `src/server/arr/sonarr.ts`: present on a POST response, null on some `?tvdbId=` reads. A missing
   block means "nothing on disk yet" — never an error, and never a reason to treat the show as free.
2. **A show Sonarr does not track has no episode rows.** A request is priced *before* the add, so any
   estimate has to use the lookup draft's season statistics. `/episode?seriesId=` cannot answer for a
   series that was never added, and is the wrong question for this path.

## What the estimator does with them

`src/server/capacity/series.ts`, pure: average episode = `sizeOnDisk / episodeFileCount`; rate =
average / `runtime`; comparable shows are within ±25% of the requested runtime, newest twelve first;
the result is their median. Estimate = episodes × runtime × rate. When nothing comparable is on
disk, the rate falls back to the quality profile's `maxSize` per minute — the same ceiling the film
path uses — so a brand-new install still gets a number, just a more generous one.

Episode count comes from `requestedEpisodeCount`: whole series is every season but specials; a scope
is exactly those seasons; and if any wanted season has no count the answer is null rather than a
partial sum.

## Not verified in this session

No live Sonarr payload was read — no credential was used. The field names above are the ones
`src/server/arr/sonarr.ts` and `src/server/arr/snapshot.ts` already read from real responses, plus
`runtime`/`added`, which every fixture uses. The first real series ask against a populated Sonarr is
the confirmation; if the estimate comes back "unknown", check `statistics` first.
