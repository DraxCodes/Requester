# Capture report

- Commit: `2355a92` + uncommitted changes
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
- `search-empty-375-dark.png` (no results)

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
| PASS | the signed-in name is legible and complete at 375 | {"width":56,"height":16,"clipped":false,"title":"Alexandra Whitmore","pastRight":-16} |
| PASS | the search reports a busy state while it runs | Searching… |
| PASS | a search with no results offers a way back | line true, clear true, busy null |
| PASS | every keyboard stop shows a focus ring on the shelf (`/`) | 5/5 |
| PASS | every keyboard stop shows a focus ring on settings (`/settings`) | 16/16 |
| PASS | the settings tab order reaches both integrations | 16 stops, page / form / radarr / sonarr |
| PASS | signing out and back in returns to the shelf | / |
| PASS | no console errors on the normal path |  |
