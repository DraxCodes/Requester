# Capture report

- Commit: `5df19a0` + uncommitted changes
- Command: `npm run capture` (seam `verify.capture`)
- Database: `data/verify/requester.db` (disposable, seeded by `npm run seed`)
- Server: the real production build on http://localhost:3100, verify-only secrets

## Screenshots

- `empty-375-dark.png`
- `empty-900-dark.png`
- `empty-375-light.png`
- `empty-900-light.png`
- `setup-375-dark.png`
- `search-pending-375-dark.png`

## Assertions

| Result | Assertion | Detail |
| --- | --- | --- |
| PASS | server is ready |  |
| PASS | setup token printed to the server log | 64 chars |
| PASS | / while unconfigured redirects to /setup | /setup |
| PASS | wrong token is rejected with a message | That token does not match. Check the container logs. |
| PASS | a failed submit keeps what was typed and never echoes the password | {"name":"Alexandra Whitmore","email":"verify@requester.test","token":64,"password":0} |
| PASS | the correct token completes setup |  |
| PASS | /setup is closed once an admin exists | status 404 |
| PASS | sign-in reaches the shelf |  |
| PASS | no spinner or skeleton in front of the empty state |  |
| PASS | no horizontal overflow at 375 dark | 375 <= 375 |
| PASS | no horizontal overflow at 900 dark | 900 <= 900 |
| PASS | no horizontal overflow at 375 light | 375 <= 375 |
| PASS | no horizontal overflow at 900 light | 900 <= 900 |
| PASS | the signed-in name is visible and sign-out is on screen at 375 | {"width":104,"height":20,"pastRight":-16,"name":"Alexandra Whitmore"} |
| PASS | the search reports a busy state while it runs | Searching… |
| PASS | a search with no results offers a way back |  |
| PASS | every keyboard stop shows a focus ring | 3/3 |
| PASS | no console errors on the normal path |  |
