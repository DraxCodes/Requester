# The capture harness

`npm run capture` → `node scripts/capture.mjs`. It is the only accepted source of visual
evidence, and the seam names it as `verify.capture`. Shared constants live in
`scripts/verify-config.mjs`.

## What one run does, in order

1. **Seeds** a disposable database at `data/verify/requester.db` (`scripts/seed.mjs`).
2. **Builds**, unless `--no-build` is passed. This no longer requires stopping a dev server: on
   `next 16.4.6` dev writes `.next/dev/` and the build writes `.next/` (`docs/notes/next-16.md`).
3. **Copies** `.next/static` and `public/` into `.next/standalone/`. A standalone build
   does not include them, so skipping this serves a page with no CSS.
4. **Starts** `node .next/standalone/server.js` on `:3100`, bound to `127.0.0.1`, with
   `NODE_ENV=production`, the verify-only secrets, and `DATABASE_PATH` pointing at the
   disposable file. The artifact under test is the one that ships, not `next start`.
5. **Reads the setup token from the server's output.** It rotates on every boot, so the
   banner is the only honest source. The harness accumulates stdout and stderr together
   before matching; the regex expects exactly 64 hex characters alone on a line. Changing
   the banner format breaks the run, not the app.
6. **Drives the first run** in headless Chromium and asserts, then writes the evidence.
7. **Seeds the rails** into the same disposable database after the empty-state shots, using
   `seedRows()` from `scripts/seed.mjs`. It writes **seventeen** rows — the three on `/browse` plus
   `trending-movie-week` and `trending-tv-week`, the kind-filtered editions, plus the eight
   `genre:` rows (popular, upcoming, top rated and hidden gems for each kind) and the four
   `season:christmas:*` rows the genre and seasonal evidence photographs — and returns the row
   count, which the run asserts is 17 so a drifted row id cannot pass as a short page. The
   fixtures are real TMDB poster paths, so the images still come through the app's proxy over
   the network; only the list and titles are fixed. No TMDB API key is needed for a capture.
   Later, saving the fake key clears every row snapshot, so the run re-seeds straight after it;
   `clearRow()` drops one row to produce the partial-rail state. The seasonal assertions branch
   on whether the run's UTC date falls inside the Christmas window: in season they assert the
   four seasonal rails and the preview, off season the closed-window panel.

## The assertions are the point

A screenshot with no assertion beside it is a picture. The run fails non-zero on any miss:

- `/` while unconfigured redirects to `/setup`.
- A wrong token is rejected **and** keeps the typed name, email and password length, and
  never echoes the password back.
- The correct token signs the new admin in and lands on the shelf, with no second sign-in
  screen; `/setup` then returns 404, and `?done=1` still renders the one-time card.
- `/login` sends an already-signed-in browser to the shelf.
- No spinner or skeleton in front of the empty state.
- No horizontal overflow at each declared width and theme, on every captured screen —
  including `/setup`, which used to be a single 375/dark shot.
- The signed-in name is legible at 375 — the visible text fits without an ellipsis, and the
  full name is on the element as its `title` — and sign-out is on screen.
- The wordmark is a link home and Admin carries `aria-current="page"` inside the admin area.
- Search reports a busy state while it runs, and the zero-result copy appears after.
- The wall shows at least 12 posters, every box is 2:3 within 0.01, and CLS stays under
  0.01 while the images load. (Historically; the surface is now three rails — see the rail
  claims below.)
- The shelf shows four rails — `Just added` (the Plex library's own `addedAt`, newest first:
  three cards, two posters and one uncached placeholder) then the three TMDB rails — and
  browse shows the three named rails with exactly `19 / 12 / 12` titles, plus a fourth
  in-season `Christmas picks` rail (6 titles) when Christmas is open on the run's date. The Films and Series
  cuts show `15 / 12` and `12 / 12` (plus the `Christmas films` / `Christmas series` preview
  when open) with every card's link matching the cut (`/browse/movie/…`
  or `/browse/tv/…`). The filter is proven on the data, not the heading.
- Every rail is wider than its scrollport while the page itself does not overflow, and the
  third card is partly visible, so the row reads as a rail rather than a crop.
- A rail is focusable as a region, and ArrowRight scrolls it without entering all 43 cards.
- Only the first rail's first four posters are eager; every other poster is lazy, and the
  first rail decodes at least two through an `/api/img/` path.
- A search on `/` narrows across every rail and drops the ones that miss; a search that
  matches nothing says so without claiming the lists are empty.
- One failed rail keeps its heading and its "TMDB didn't answer" note beside the rails that
  worked; exactly one page-level retry is offered.
- `?type=banana` renders All with a 200; a search on `/browse` owns the page and hides both
  rails and chips.
- A genre page draws the universal cuts as sibling rails — both kinds get
  `Popular`, `Top rated` and `Hidden gem` rails (`Popular sci-fi films`,
  `Popular sci-fi & fantasy series`, …), one kind gets `Coming soon` too — with no sort
  chip row and no title repeated across sibling rails. The `?sort=upcoming` deep link
  keeps its narrow two-rail meaning, an unknown genre falls back to the default three,
  and a film-only genre under Series shows the films-only panel instead of an empty rail.
- A seasonal collection (`?season=christmas`) draws `Popular` and `Top rated` rails per
  kind while its UTC window is open, marks its chip current and hides the genre menu; a
  closed window draws no rails, calls TMDB nothing and offers `Browse everything`. The
  default browse page shows one in-season preview rail (`Christmas picks` in December)
  and the seasonal chip group lists only active collections.
- Poster captions share one baseline inside every rail at 375 and at 900: cards are grouped
  by their poster's top edge and each group's meta rows must land within 0.5px.
- Only the first rail's first four posters are eager and the rest lazy, and every loaded
  poster came through a local `/api/img/` path.
- The proxy returns an image with `cache-control: private, … immutable`, refuses an anonymous
  browser context with 404, and rejects a non-TMDB path and a traversal path with 400.
- A failed Radarr connection test answers with a sentence, not a stack, and does not echo
  a key.
- While that test runs, only the clicked button names its work ("Testing…"); the other
  keeps its own label and both are disabled.
- A saved key comes back as `••••` plus its last four, the field is cleared, and the
  plaintext appears nowhere in the page.
- `/settings/integrations` states the encryption promise exactly once, and all three cards name
  the empty key state the same way ("Current key not set").
- The overview is photographed empty (four zero numbers, the designed empty chart, no attention
  row) and populated (eight weeks, the caption's counts, the status rule with `Waiting on you`, the
  failed row). Neither state contains the word "Connected": the health strip is a past-tense
  verdict from a stamp.
- `/requests` as the admin shows the seeded waiting ask (`Tom & Jerry`, `asked by Alexandra · 4
  hours ago`, `≈ 12.3 GB · 500 GB free on /storage/Movies`) in the `Waiting for you` queue above
  the cuts, with `Approve` and `Decline`, while its list row wears `Waiting for approval` and its
  title page's chip adds "An admin has to say yes." The overview's `Needs your decision` stat
  counts the same row (`1`) and the status rule totals six.
- A stored Radarr test that fails turns the overview's verdict to `Needs attention — Radarr's last
  check failed` in the danger tone, not a live status; restoring the address puts the stamp back.
- Every keyboard stop on `/`, `/browse`, the overview, integrations, accounts page 2 and
  invitations shows a focus ring, the two list pages record at least 49 stops each (a capped pass
  is a truncated pass), and the integrations pass reaches both `radarr` and `sonarr` contexts.
- Accounts page one of eleven shows ten cards, `Showing 1–10 of 11`, a Next link and no Previous;
  page two shows one card and the way back. `?page=999` lands on the last page, not an empty one.
  With only two accounts the summary still says `Showing 1–2 of 2` and no pager is drawn.
- Invitations says invite links "aren't built yet", renders exactly one link (to Accounts), draws no
  form, and states that this build stores no invitation token.
- A title page shows a six-card cast rail with one initials fallback, every card in
  a 4:5 box, and the rail overflows its scroller.
- A title page offers one trailer disclosure per playable video, named in TMDB's
  order; nothing reaches `youtube-nocookie.com` until a disclosure opens; opening a
  second closes the first; one video is one "Watch the trailer" control; no video
  is no control.
- A rail's arrows are hidden at 375, shown at 900 with the back arrow disabled at
  the start, the forward arrow scrolls, the back arrow then enables, and a poster
  rail uses the same control.
- Signing out and back in returns to the shelf.

## Traps inside the harness

- **A `ul[role="list"]` on `/requests` is not the request list.** The filter chips, the sort
  links and the approval queue each render their own `ul[role="list"]`, so a row selector of
  `main ul[role="list"] > li` reads the chips as requests and a retry click lands on a sort.
  The rows carry `data-request-list`; select that. The queue's row count is scoped inside
  `[data-approval-queue]`.
- **The TMDB stub answers search by kind, not only `/search/multi`.** The catalogue search
  falls back to `/search/movie` and `/search/tv` when the mixed search finds nothing; a stub
  that 404s those turns a zero-result assertion into the error panel. The stub filters
  `SEARCH_STUB`'s `results` by `media_type` for the two typed paths.
- **The arr stub answers `/api/v3/diskspace` so the queue can print free space.** Without it the
  decision line honestly said `Free space unknown`; the stub maps its folders to
  `{ path, freeSpace, totalSpace }` and `readDiskspace` matches the configured root folder.
- The deliberate `/setup` 404 is filtered out of `consoleErrors`; without that filter the
  run fails on its own passing assertion.
- The header's Sign-out button is also `type=submit` and sits first in the DOM, so a search
  submit must be scoped to its own form (`form[role="search"] button[type="submit"]`).
  An unscoped `button[type="submit"]` signs the session out mid-run.
- The capture records whether the tree was dirty (`git status --porcelain`) so evidence
  says which commit it describes.
- **Two capture runs at once corrupt each other.** Both seed
  `data/verify/requester.db` (delete and recreate) and both bind `:3100`. The later seed
  wipes the database under the first server, so its setup POST lands with no admin and the
  run dies waiting for the shelf — which reads like an app regression, not a harness race.
  On Windows the second process can also die on a locked `capture-*.log` before printing
  anything useful. Check for a live `scripts/capture.mjs` and its
  `.next/standalone/server.js` before starting another, and run exactly one.
- **`page.unroute()` while a held request is still pending throws asynchronously.** The
  harness delays a POST to observe a busy label, then removes the route; the delayed
  `route.continue()` then rejects with `Route is already handled!`, and because that
  rejection happens in a handler nobody awaits, **the whole node process dies** — the run
  prints its passing assertions and then exits 1 with a stack trace. Unroute only after the
  held request has answered (wait for its result in the DOM), and write
  `route.continue().catch(() => {})` so a late continue can never kill a run.
- **Deduplicating keyboard stops by tag and label hides whole forms.** The settings page has
  two `Name` fields and two `Save` buttons, so a `tag + label` uniqueness check silently
  dropped every Sonarr stop while the report still read "every stop shows a ring". Mark each
  visited element (`data-kb-pass`) and stop on the first repeat instead; the record then
  proves coverage, and a `Context` column from the form's `input[name="type"]` keeps the two
  integration groups distinguishable.
- **The admin panel is four routes; `/settings` is the overview.** A capture that still looks
  for `#radarr-url` on `/settings` times out and reads like the form vanished. Keys live on
  `/settings/integrations`, accounts on `/settings/accounts`, invitations on
  `/settings/invitations`. A server action posts back to the route that renders it, so the
  held-POST matcher has to name `/settings/integrations`, not `/settings`.
- **Pagination evidence creates nine extra accounts through the real form.** That loop is the
  slowest part of the run, and it is deliberate: eleven accounts fill page one at ten and leave
  exactly one on page two. The roster is oldest-first, so the first admin and Dana stay on page
  one and the last-created account proves the Previous link.
- **A link count on an admin page includes the section nav.** Counting `a[href="/settings/accounts"]`
  on Invitations finds two (the Accounts tab and the CTA), so the assertion matches the CTA's text
  as well. Assertions that count controls on these routes must name the control, not the href.
- **Saving a key scrolls the page** (Playwright clicks a low button), so the sticky header
  lands mid-image on the next full-page shot. Scroll to the top before every
  `page.screenshot({ fullPage: true })`, not just the first.
- **A card fixture written after a detail fixture erases the detail.** `TRENDING_TV_FIXTURES`
  (the Series cut) and `SHELF_FIXTURES` share tmdb ids, so whichever row is written last owns
  the `media_cache` payload. When `seedRows()` wrote `trending-week` first, the Series cut
  overwrote The Chosen with a card: the title page had no cast and no seasons, and it looked
  like the app had dropped the block. Write the filtered editions first and `trending-week`
  last (the seed has a comment saying so), and assert something only the detail payload can
  produce — a season row — rather than the page merely rendering.
- **The verify port is 3100 by default, and another local server can hold it.** A capture that
  fails with `EADDRINUSE 127.0.0.1:3100` while the build succeeded is a port collision, not an app
  fault. `CAPTURE_PORT=3110 npm run capture` moves the whole run (server, browser base URL); do
  not kill a process you did not start. The default stays 3100, which is the seam's promise.
- **The season fixtures carry real TMDB art paths.** `SEASON_FIXTURES` in `scripts/seed.mjs` has
  season posters and episode stills chosen once from a live payload, so the grid and rows
  photograph real images rather than fallbacks. A payload cached before lane 5 lacks the fields
  and renders the typographic `S3`/`S1E3` fallback — that is the honest state, not a bug.
- **A genre rail is seeded by a hand-written row id.** `src/lib/genres.ts` builds
  `genre:<kind>:<id>:<sort>` and `scripts/seed.mjs` repeats those literals as keys, exactly
  like the fixed rows; a drift shows up as an empty rail. Seeding the *upcoming* rail with a
  title from the popular rail's year would photograph a 2022 series under "coming soon", so
  only a forward-dated fixture goes there.
- **The after-air synopsis recheck cannot be driven from the capture.** Its window is a payload
  fetched *before* an episode's air date but still inside the 6 h TTL, and its throttle is
  in-process memory (15 min). `tests/browse.test.ts` pins both the predicate and the
  failed-fetch throttle; the capture photographs the two visible states instead.
- **The update row is time-based, so the harness forces every state.** The row shows the cached
  answer for a day, so a run cannot wait for the clock. `scripts/update-stub.mjs` serves the
  manifest and is reconfigured per assertion (`9.9.9` for available, `fail` for the failure,
  `0.1.0-verify` to restore), and **Check now** bypasses the freshness window. A reload is used
  only to prove it does **not** check again. The unconfigured state cannot be photographed here
  because the verify server always has `UPDATE_MANIFEST_URL` set; `tests/update.test.ts` covers
  it.
- **A seeded season is fresh, so a "TMDB is down" assertion never reaches the failure.**
  `seedSeasons()` stamps rows with `new Date()`, and `getSeason` serves a fresh row without a
  call; adding the season to the stub's `failedSeasons` set then changes nothing and the stale
  sentence never appears. Age the row past `SEASON_TTL_MS` with
  `seedSeasons({ rows: [fixture], fetchedAt: new Date(Date.now() - 7 * 60 * 60 * 1000) })`
  before the navigation, then fail the fetch.
- **The season stub counts calls, so a warm page is provable, not assumed.** The stub answers
  `/3/tv/{id}/season/{n}` and appends every request to `seasonRequests()`; the detail calls are
  logged separately in `detailRequests()`. That is what turns "the title page costs no call"
  and "the first season view costs exactly one" into assertions. The stub does **not** answer
  title-detail endpoints, so a warm title that decides to refetch 404s into "showing what we
  had" — which is why the seed must leave a real detail payload.
- **Plex has its own stub, and a tag renders must not call it.** `scripts/plex-stub.mjs` answers
  `/library/sections` and one page per section, filtering on the request's `type` so a `type=4`
  episode sweep cannot be served the show rows and look like an empty index. `plexStub.calls` is
  the record, so "a page render opened no Plex socket" is an assertion, not an assumption. Plex is
  configured through the real form and synced with **Sync now** before any shelf shot. Two
  placement rules: the search-result tag check must sit in the search section, because search
  needs the TMDB key the run saves late and the Plex block runs while the verify database is
  deliberately unconfigured; and the owned card's title (`475557`) needs a seeded detail payload
  (genres/runtime/cast), or its page is a card-only row with the stale sentence under the pill —
  the same trap as the fixture overwrite above. The episode evidence reuses the trap: One Piece
  (`37854`) is enriched in `SHELF_FIXTURES` with a season, and its S1 payload lives in
  `SEASON_STUB`, because the TMDB stub answers no title-detail endpoints at all.
- **Waiting for a role instead of for the action races the server action.** An idle
  `/settings/integrations` has no `[role="status"], [role="alert"]` node at all (measured), and the
  save sentence appears about 125 ms after the click — but a transient empty node can be matched
  first. Then the run navigates to `/` before the credential is committed, the shelf renders
  "connect TMDB" while the key is already in the database, and it reads like a broken fetch. Wait
  for the success sentence or the mask value, never for the existence of the role. `scripts/capture.mjs` now carries
  `waitForText(page, selector, text)` for this: the accounts and stamp flows wait for the sentence
  the action is about to render ("is now an admin.", "settings saved.", "answered"). The full story
  is in `docs/evidence/live-tmdb.md` → "What cost time".
- **The header's account name is shortened at 375 on purpose.** The visible text is the first
  name; the full name is the element's `title` and an `sr-only` copy, because the full name
  needs 111px of a 77px slot beside Settings and Sign out. Assert the `title` attribute (and
  `scrollWidth <= clientWidth` for clipping), never `textContent` — it holds both copies.
- **A hidden iframe is not an unloaded iframe.** `loading="lazy"` inside a closed
  `<details>` is what keeps the player off the network; the capture asserts the
  absence of a request, not the absence of the element, because the settled shape
  has no client island to add it on open. Closing a disclosure hides the player but
  does not stop playback — YouTube's own controls are the stop. A `name` attribute
  on the disclosures makes them mutually exclusive in browsers that support it, so
  only one player is visible at a time.
- **The player's console is not the app's console.** YouTube logs its own errors
  into the page; `consoleErrors` filters by `youtube-nocookie.com` / `youtube.com`
  origin, never by message text, so an app error that mentions the word still fails.
- **A smooth scroll has not finished when `click()` resolves.** Waiting for
  `scrollLeft > 1` passed at 3px, before the back arrow had enabled, and the
  assertion at the destination failed. Wait for the state that changes at the
  destination (`[data-rail-prev="<id>"]` no longer disabled), then a short pause
  only so the screenshot catches a settled frame.
- **An element screenshot taller than the viewport stitches through the sticky header.** Playwright
  scrolls to capture a tall block, and the `sticky top-0` app header lands across the first cards
  (the season grid photographed that way). `shotBlock()` hides the first `<header>` with
  `visibility` for the shot and restores it; layout does not move because visibility keeps its space.
- **A full-page screenshot from the top never requests the lazy images.** `loading="lazy"`
  posters below the fold are not fetched, so the PNG shows the w92 blur placeholder and the
  evidence proves the network, not the layout. `settleImages()` flips `img.loading` to `eager`
  and awaits `img.decode()` before the shot. This is why the first browse captures at 375 looked
  like coloured smudges under the first row while 900 looked perfect: the taller page had more
  un-requested rows.
- **A cookie-less GET of a guarded route is not a smoke test.** `Invoke-WebRequest …/browse`
  follows the guard's redirect and returns **200 with the shelf's HTML**, which reads exactly
  like "the new route renders the old page". Hit `/api/dev-sign-in` first and pass the session
  cookie, or look at the dev view in a browser that already has one.
- **Never run two capture runs at once.** They share `data/verify/requester.db` and
  `.next/standalone/`; the second `seed()` deletes and recreates the file under the first
  run's already-booted server, and the first then fails at the setup submit
  (`h1:has-text("What are we watching next?")` times out) while its own log looks clean.
  On Windows the loser of the race can also fail to start with `EBUSY … unlink
  data\verify\requester.db`, and a duplicated `Tee-Object` to one log file fails with
  "being used by another process". Before a run, check for a leftover
  `capture.mjs` / `.next\standalone\server.js` node process; if a run was killed, kill both
  before starting another. Windows PowerShell also starts pipeline elements concurrently,
  so a failing `Tee-Object` does **not** prevent `node` from starting — redirect to a file
  with `*>` instead of tee-ing when a run must not be duplicated.

## Output

`docs/evidence/`: `setup-{375,900}-{dark,light}.png` (the install screen),
`setup-done-375-dark.png` (the one-time card), `empty-{375,900}-{dark,light}.png`,
`shelf-{375,900}-{dark,light}.png` (home, Just added then three rails),
`title-pending-{375,900}-{dark,light}.png` (the asker's waiting chip),
`requests-queue-{375-dark,900-light}.png` (the admin's approval queue close up),
`shelf-films-375-dark.png`, `shelf-films-900-light.png` (home under the Films cut),
`browse-{375,900}-{dark,light}.png` (the fixed rails plus the in-season preview when open),
`browse-films-{375,900}-{dark,light}.png` and `browse-series-{375,900}-{dark,light}.png`
(both cuts, both widths and themes), `browse-rail-focus-{375-dark,900-light}.png` (a rail
focused and scrolled), `browse-rail-arrows-900-light.png` (a poster rail's edge arrows,
mid-scroll), `browse-partial-{375-dark,900-light}.png` (one rail failed beside
the ones that worked), `browse-genre-sci-fi-{375,900}-{dark,light}.png` (a genre page with
its universal cuts), `browse-genre-sci-fi-upcoming-{375,900}-{dark,light}.png` (the same page
coming soon), `browse-genre-sci-fi-films-{375,900}-{dark,light}.png` (the genre
narrowed to films), `browse-season-christmas-{375,900}-{dark,light}.png` (a seasonal
collection), `browse-season-christmas-films-{375,900}-{dark,light}.png` (the collection
narrowed to films), `title-genres-{375,900}-{dark,light}.png` (a title page's clickable
genre chips), `poster-genre-375-{dark,light}.png` (the card meta line close up), `title-{375,900}-{dark,light}.png`
(a title page), `title-cast-{375-dark,900-light}.png`,
`title-cast-fallback-{375-dark,900-light}.png`,
`title-cast-arrows-900-light.png`, `title-cast-arrow-focus-900-light.png` and
`title-trailers-{375-dark,900-light}.png` (the cast rail, the initials fallback, the
rail's arrows and their focus ring, and the closed trailer list close up), `title-trailer-open-{375-dark,900-light}.png`,
`title-trailer-second-375-dark.png`, `title-trailer-single-375-dark.png` and
`title-no-trailer-375-dark.png` (the player states), `title-tv-{375,900}-{dark,light}.png`
(a series page with its season grid), `title-seasons-{375-dark,900-light}.png` and
`title-seasons-hover-{375-dark,900-light}.png` (the season poster grid close up and a hovered
card), `title-season-single-375-dark.png` (a one-season series), `season-{375,900}-{dark,light}.png`
(a season page), `episode-{375,900}-{dark,light}.png` (an episode page: banner and synopsis),
`episode-no-synopsis-375-dark.png` (an aired episode with none), `episode-error-375-dark.png`
(a failed season load, with a retry), `season-empty-375-dark.png`, `season-unaired-375-dark.png`,
`season-error-375-dark.png` and `season-stale-375-dark.png` (the season states),
`search-{375,900}-{dark,light}.png` (results), `search-none-375-dark.png`
(zero matches, catalogue search),
`settings-{375,900}-{dark,light}.png` (the administration overview, empty),
`settings-overview-populated-{375-dark,900-light}.png` (the overview with six requests:
four numbers, the status rule with the waiting ask, eight weeks, the attention row),
`settings-integrations-{375,900}-{dark,light}.png` (the keys form),
`settings-invitations-{375,900}-{dark,light}.png` (the empty invitation seam),
`settings-test-375-dark.png` (the connection
result), `settings-saved-{375-dark,900-light}.png` (a key saved and masked),
`settings-stamp-failed-375-dark.png` (a stored-row test that failed: the stamp turns
danger-toned),
`settings-accounts-{375-dark,900-light}.png` (page one of eleven accounts: ten cards and
the shared control), `settings-accounts-page2-375-dark.png` (page two: one card, a Previous
link and no Next),
`settings-update-375-dark.png` (the update row naming a newer release beside `Check now`),
`search-pending-375-dark.png`, `search-empty-375-dark.png`, plus `keyboard.md` (tab order
and focus behaviour on `/`, the overview, integrations, accounts and invitations, browse
results and a title page) and `capture.md`
(the run log). `docs/evidence/capture.md` is the artefact to cite in a review; the images
alone are not.

The live half of the same surfaces — a real container, a credential saved through Settings, the
wall from TMDB's trending list, the three rows, a search and the title page it opens — is not part
of this harness. It is observed once in `docs/evidence/live-tmdb.md`, and a `--live` mode is the
way to make it repeatable.

## Traps found while adding the wall

- **A full-page screenshot of a scrolled page paints the sticky header mid-image.** The run
  clicks a button low on `/settings`, then screenshots; the header lands over the Radarr
  card. Call `window.scrollTo(0, 0)` and wait a frame before `page.screenshot({ fullPage: true })`.
- **`img[alt]` does not mean "the poster".** The blur layer is an `<img alt="">`, so a
  selector on the alt attribute counts every poster twice. The full poster carries
  `data-poster-image`; select that.
- **The wall's images are real TMDB files even though the list is a fixture.**
  `seedShelf()` writes the list and titles into the verify database; the browser still
  fetches the poster bytes through `/api/img`, so a capture with no TMDB key still exercises
  the proxy, the cache headers and the network latency.

## Adding a screen to the evidence

Add the assertion and the screenshot in the same breath, name the file for its state and
viewport, and keep the 900-wide desktop shot when a human will look at it. A 375-only
capture is mobile evidence, not a desktop screenshot.