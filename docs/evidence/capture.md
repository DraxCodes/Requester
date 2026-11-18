# Capture report

- Commit: `f38e87d` + uncommitted changes
- Command: `npm run capture` (seam `verify.capture`)
- Database: `data/verify/requester.db` (disposable, seeded by `npm run seed`)
- Server: the real production build on http://localhost:3100, verify-only secrets

## Screenshots

- `empty-375-dark.png` (empty state)
- `empty-900-dark.png` (empty state)
- `empty-375-light.png` (empty state)
- `empty-900-light.png` (empty state)
- `shelf-375-dark.png` (poster wall)
- `shelf-900-dark.png` (poster wall)
- `shelf-375-light.png` (poster wall)
- `shelf-900-light.png` (poster wall)
- `browse-375-dark.png` (browse rows)
- `browse-900-dark.png` (browse rows)
- `browse-375-light.png` (browse rows)
- `browse-900-light.png` (browse rows)
- `title-375-dark.png` (a title page)
- `title-900-dark.png` (a title page)
- `title-375-light.png` (a title page)
- `title-900-light.png` (a title page)
- `search-375-dark.png` (search results, local stub)
- `search-900-dark.png` (search results, local stub)
- `search-375-light.png` (search results, local stub)
- `search-900-light.png` (search results, local stub)
- `settings-375-dark.png` (settings)
- `settings-900-dark.png` (settings)
- `settings-375-light.png` (settings)
- `settings-900-light.png` (settings)
- `setup-375-dark.png` (first run)
- `setup-900-dark.png` (first run)
- `setup-375-light.png` (first run)
- `setup-900-light.png` (first run)
- `settings-test-375-dark.png` (a plain-language connection result)
- `settings-saved-375-dark.png`, `settings-saved-900-light.png` (a saved key, masked)
- `setup-done-375-dark.png` (the one-time card)
- `search-pending-375-dark.png` (busy)
- `search-empty-375-dark.png` (no results, shelf filter)
- `search-none-375-dark.png`, `search-none-375-light.png` (no results, catalogue search)
- `search-page2-375-dark.png` (page 2 of results)
- `search-error-375-dark.png` (a failed search)
- `browse-unconfigured-375-dark.png` (browse before a key exists)

## Assertions

| Result | Assertion | Detail |
| --- | --- | --- |
| PASS | server is ready |  |
| PASS | setup token printed to the server log | 64 chars |
| PASS | / while unconfigured redirects to /setup | /setup |
| PASS | no horizontal overflow on setup at 375 dark | 375 <= 375 |
| PASS | no horizontal overflow on setup at 900 dark | 900 <= 900 |
| PASS | no horizontal overflow on setup at 375 light | 375 <= 375 |
| PASS | no horizontal overflow on setup at 900 light | 900 <= 900 |
| PASS | wrong token is rejected with a message | That token does not match. Check the container logs. |
| PASS | a failed submit keeps what was typed and never echoes the password | {"name":"Alexandra Whitmore","email":"verify@requester.test","token":64,"password":0} |
| PASS | setup signs the admin in and lands on the shelf, no second sign-in | / as Alexandra Whitmore |
| PASS | the one-time Setup complete card still renders | status 200 |
| PASS | /setup is closed once an admin exists | status 404 |
| PASS | /login sends a signed-in browser to the shelf instead of a second sign-in | / |
| PASS | no spinner or skeleton in front of the empty state |  |
| PASS | no horizontal overflow on the empty shelf at 375 dark | 375 <= 375 |
| PASS | no horizontal overflow on the empty shelf at 900 dark | 900 <= 900 |
| PASS | no horizontal overflow on the empty shelf at 375 light | 375 <= 375 |
| PASS | no horizontal overflow on the empty shelf at 900 light | 900 <= 900 |
| PASS | browse with no credential names the cause once and who can fix it | Find something to watch — cause true, repeats 1, settings true |
| PASS | the verify shelf was seeded | 15 titles |
| PASS | the wall shows at least 12 posters | 15 |
| PASS | every poster sits in a 2:3 box | 15 boxes |
| PASS | posters below the first row load lazily | 4 eager / 11 lazy |
| PASS | posters load through the app's proxy | 15/15 loaded |
| PASS | no layout shift while the wall loads | CLS 0.000 |
| PASS | the poster src is a local proxy path | /api/img/t/p/w342/1g0dhYtq4irTY1GPXvft6k4YLjm.jpg, /api/img/t/p/w342/4j0PNHkMr5ax3IA8tjtxcmPU3QT.jpg |
| PASS | poster captions share one baseline at 375 | 8 rows, 15 cards, worst 0px |
| PASS | poster captions share one baseline at 900 | 4 rows, 15 cards, worst 0px |
| PASS | the proxy serves an image with a long private immutable cache | 200 image/jpeg private, max-age=31536000, immutable |
| PASS | the proxy serves nothing without a session | status 404 |
| PASS | the image proxy rejects a non-TMDB path | status 400 |
| PASS | the image proxy rejects path traversal | status 400 |
| PASS | no horizontal overflow on the poster wall at 375 dark | 375 <= 375 |
| PASS | no horizontal overflow on the poster wall at 900 dark | 900 <= 900 |
| PASS | no horizontal overflow on the poster wall at 375 light | 375 <= 375 |
| PASS | no horizontal overflow on the poster wall at 900 light | 900 <= 900 |
| PASS | the verify browse rows were seeded | 3 rows, 39 titles |
| PASS | browse shows the three named rows | Popular this week / Films in cinemas soon / Airing this week |
| PASS | every browse row renders its titles | 15 / 12 / 12 |
| PASS | every browse poster sits in a 2:3 box | 39 boxes |
| PASS | browse cards link to their title pages | 39 links, first /browse/movie/634649 |
| PASS | only the first row loads posters eagerly | 4 / 0 / 0 |
| PASS | browse search is a plain GET form | get /browse |
| PASS | no horizontal overflow on browse at 375 dark | 375 <= 375 |
| PASS | no horizontal overflow on browse at 900 dark | 900 <= 900 |
| PASS | no horizontal overflow on browse at 375 light | 375 <= 375 |
| PASS | no horizontal overflow on browse at 900 light | 900 <= 900 |
| PASS | a title page names the title, the year and the length | Spider-Man: No Way Home — 2021·Film·2h 28m·Released |
| PASS | a title page shows genres and cast | 3 genres |
| PASS | a title page's poster holds 2:3 | 0.667 |
| PASS | a title page has a way back to browse |  |
| PASS | no horizontal overflow on a title page at 375 dark | 375 <= 375 |
| PASS | no horizontal overflow on a title page at 900 dark | 900 <= 900 |
| PASS | no horizontal overflow on a title page at 375 light | 375 <= 375 |
| PASS | no horizontal overflow on a title page at 900 light | 900 <= 900 |
| PASS | a title URL with an unknown type is a 404 page | status 404 |
| PASS | a title URL with a non-numeric id is a 404 page | status 404 |
| PASS | the encryption promise is told once on settings | 1 mention of “encrypted” |
| PASS | the empty-key state has one name | 3 “Current key”, 0 “Saved key” |
| PASS | only the running button names its own work | Save (disabled) / Testing… (disabled) |
| PASS | a failed connection test answers in plain language | Couldn't reach that address. Is Radarr running and on the same network? |
| PASS | no key is echoed into the connection result | Couldn't reach that address. Is Radarr running and on the same network? |
| PASS | the wordmark links home and Settings marks the current page | {"brand":"Requester","settingsCurrent":"page"} |
| PASS | no horizontal overflow on settings at 375 dark | 375 <= 375 |
| PASS | no horizontal overflow on settings at 900 dark | 900 <= 900 |
| PASS | no horizontal overflow on settings at 375 light | 375 <= 375 |
| PASS | no horizontal overflow on settings at 900 light | 900 <= 900 |
| PASS | a saved key shows only its last four, and the plaintext is never rendered | mask ••••cdef; field cleared: true |
| PASS | the key saved and came back masked to its last four |  |
| PASS | search names the query and renders the stub's titles | Results for “dune” — 2 posters |
| PASS | search drops people and malformed results | filtered |
| PASS | search results link to their title pages | /browse/movie/438631, /browse/tv/84773 |
| PASS | search pagination names the next page | Page 1 of 2; /browse?q=dune&page=2 |
| PASS | a search owns the page heading instead of the browse one | Results for “dune” |
| PASS | results offer a labelled way back to the rows | /browse |
| PASS | search results are in the server HTML, not a client fetch | status 200, 23074 bytes |
| PASS | no horizontal overflow on search results at 375 dark | 375 <= 375 |
| PASS | no horizontal overflow on search results at 900 dark | 900 <= 900 |
| PASS | no horizontal overflow on search results at 375 light | 375 <= 375 |
| PASS | no horizontal overflow on search results at 900 light | 900 <= 900 |
| PASS | a search with no results names the query and offers a way back | line true, posters 0, clear true |
| PASS | the second page names its position and offers the way back | Results for “dune” — Page 2 of 2; /browse?q=dune |
| PASS | a failed search says so, keeps the query and offers a retry | Results for “boom” — says true, retry true |
| PASS | the signed-in name is legible and complete at 375 | {"width":56,"height":16,"clipped":false,"title":"Alexandra Whitmore","pastRight":-16} |
| PASS | the search reports a busy state while it runs | Searching… |
| PASS | a search with no results offers a way back | line true, clear true, busy null |
| PASS | every keyboard stop shows a focus ring on the shelf (`/`) | 21/21 |
| PASS | every keyboard stop shows a focus ring on settings (`/settings`) | 16/16 |
| PASS | every keyboard stop shows a focus ring on browse rows (`/browse`) | 44/44 |
| PASS | every keyboard stop shows a focus ring on browse results (`/browse?q=dune`) | 9/9 |
| PASS | every keyboard stop shows a focus ring on a title (`/browse/movie/634649`) | 4/4 |
| PASS | the settings tab order reaches both integrations | 16 stops, page / form / radarr / sonarr |
| PASS | signing out and back in returns to the shelf | / |
| PASS | no console errors on the normal path |  |
