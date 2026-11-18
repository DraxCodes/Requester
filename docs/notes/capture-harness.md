# The capture harness

`npm run capture` → `node scripts/capture.mjs`. It is the only accepted source of visual
evidence, and the seam names it as `verify.capture`. Shared constants live in
`scripts/verify-config.mjs`.

## What one run does, in order

1. **Seeds** a disposable database at `data/verify/requester.db` (`scripts/seed.mjs`).
2. **Builds**, unless `--no-build` is passed. This is why a dev server must be stopped
   first — it shares `.next/` (`docs/notes/next-16.md`).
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

## The assertions are the point

A screenshot with no assertion beside it is a picture. The run fails non-zero on any miss:

- `/` while unconfigured redirects to `/setup`.
- A wrong token is rejected **and** keeps the typed name, email and password length, and
  never echoes the password back.
- The correct token completes setup, and `/setup` then returns 404.
- Sign-in reaches the shelf.
- No spinner or skeleton in front of the empty state.
- No horizontal overflow at each declared width and theme.
- The signed-in name is visible and sign-out is on screen at 375.
- Search reports a busy state while it runs, and the zero-result copy appears after.

## Traps inside the harness

- The deliberate `/setup` 404 is filtered out of `consoleErrors`; without that filter the
  run fails on its own passing assertion.
- The header's Sign-out button is also `type=submit` and sits first in the DOM, so a search
  submit must be scoped to its own form (`form[role="search"] button[type="submit"]`).
  An unscoped `button[type="submit"]` signs the session out mid-run.
- The capture records whether the tree was dirty (`git status --porcelain`) so evidence
  says which commit it describes.

## Output

`docs/evidence/`: `setup-375-dark.png`, `empty-{375,900}-{dark,light}.png`,
`search-pending-375-dark.png`, plus `keyboard.md` (tab order and focus behaviour) and
`capture.md` (the run log). `docs/evidence/capture.md` is the artefact to cite in a review;
the images alone are not.

## Adding a screen to the evidence

Add the assertion and the screenshot in the same breath, name the file for its state and
viewport, and keep the 900-wide desktop shot when a human will look at it. A 375-only
capture is mobile evidence, not a desktop screenshot.