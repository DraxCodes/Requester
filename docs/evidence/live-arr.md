# Live Radarr / Sonarr pass

**Not run.** This file is the report stub that `scripts/live-arr.mjs` overwrites
when an operator runs it against real instances. The capture run in
`docs/evidence/capture.md` proves what a browser paints against a stub; this pass
is the only one that writes to a real library, so it needs explicit approval.

## What it proves that the stub cannot

- The **exact POST body this app builds** (`src/server/arr/payload.ts`) is
  accepted with 201 by Radarr 5.3.6 and Sonarr 3.0.10, carrying the pair the
  admin stored on `/requests`.
- A repeat POST is arr's own `*ExistsValidator` 400 with no second record.
- With `--search`, a queue row appears ≈10 s later and is found by the arr id;
  `hasFile` stays false until a real import completes.
- `tmdb:` resolves on Sonarr, and when the lookup is ambiguous
  (`tmdb:82856` → The Mandalorian, then an unrelated show) the cached `tvdbId`
  picks the right one; a lineup with no match is a refusal, never a guess.
- `/qualityprofile` and `/rootfolder` contain the pair the app stored, so
  `resolveDefaults` cannot hand arr an id its instance no longer offers.

## Running it

```bash
node scripts/live-arr.mjs \
  --radarr-url http://<host>:7878 --radarr-key-file <file> \
  --sonarr-url http://<host>:8989 --sonarr-key-file <file> \
  --db data/live/requester.db \
  --movie <tmdb-id absent from the library> \
  --series <tmdb-id absent from the library> --tvdb <its tvdb id> \
  --confirm-writes
```

- `--confirm-writes` is required to write; without it the run is read-only.
- `--search` sends the app's body unchanged and starts a real download. Without
  it the two search booleans are off (the council's probe setting), so a fixture
  is a row and no download; the report records which mode ran.
- `--ambiguous <tmdb> --ambiguous-tvdb <tvdb>` adds the Mandalorian-style lookup
  proof (read-only).
- The two fixtures are deleted with `deleteFiles=true` in a `finally` block, so
  a failed run still removes what it added.

The key is read from a file, sent in `X-Api-Key` and never printed; response
bodies are never dumped. The run log is `docs/evidence/live-arr-run.json` and
this report is regenerated from it, so neither can claim more than the run did.

## Deliberately stubbed, not live

Every pixel, the five chip words, the failure and unset sentences, the 60 s TTL,
the account menu and the keyboard pass. `npm run capture` owns those because they
must be reproducible; a live library is not.