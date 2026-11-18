# ADR 0003 — Metadata cache, image proxy and encrypted credentials

**Status:** accepted
**Date:** 2026-11-18
**Task:** 3 of the spec (`.scratch/requester/spec.md`)
**Issue:** none separate; task 3 is tracked in the spec

## Context

Task 3 makes the shelf real: TMDB data on screen, posters through an app-owned proxy, and
Radarr/Sonarr/TMDB keys that are encrypted at rest. The spec fixes the broad shape (server-side
TMDB, both credential shapes, `/api/img/[...path]`, `secret_enc`, masking to last 4). Three
choices inside that shape were not fixed: where the TMDB credential lives, how a list and its
per-title payloads are cached, and what prevents the proxy becoming an SSRF primitive.

The user answered the three open questions before implementation: run the `perception`
hillclimb on the wall (target 8), store the TMDB credential in Settings encrypted like an
integration with `.env` only as a capture/seed fallback, and feed the wall from TMDB
popular/trending cached through the proxy.

## Decision

1. **The TMDB credential is an encrypted setting, not an env-only secret.** It is stored in
   `app_setting` under `tmdb.credential` as a `v1.` AES-GCM payload, exactly like
   `integration.secret_enc`, and `TMDB_API_KEY` is read only when nothing is stored. The shape
   is derived from the value itself and never guessed at request time: a JWT starting `eyJ` is a
   v4 read access token (bearer header); 32 hexadecimal characters is a v3 key (query
   parameter). The same deterministic check runs at save time to refuse a paste that is neither,
   and again on read — deriving it means no stored kind can go stale or disagree with the
   ciphertext beside it. A value that is neither is refused with a sentence rather than sent
   upstream. Saving a key deletes the shelf snapshot so the next render cannot show a wall
   fetched by the old credential.

2. **Two cache levels, because they answer different questions.** `media_cache` holds one
   payload per `(tmdbId, mediaType)`; a new `shelf` row holds the ordered list the wall is
   showing and when it was fetched. Six hours is the shelf TTL. The snapshot is what makes a
   restart render the same wall and a TMDB outage show the last good one; the per-title rows
   are what make a cache hit independent of a list response. The migration is
   `drizzle/0001_brief_azazel.sql`.

3. **The image proxy accepts path segments, rebuilds a fixed origin, and requires a session.** It
   never accepts a URL. Four segments must be `t/p/<size>/<file>` with a size from TMDB's
   documented set and a file matching a conservative name pattern with an image extension;
   anything else is a 400 before a socket opens. The upstream request uses `redirect: "error"`,
   an 8-second timeout and a non-image content-type check. A successful image is served with
   `cache-control: private, max-age=31536000, immutable` — TMDB paths are content hashes, so a
   different image is a different path; `private` because the route is session-gated and a
   shared cache handing a poster to a stranger would make the gate decorative. Without the
   session check the origin is still fixed (no SSRF), but any anonymous caller could use the
   instance as a TMDB image relay, so an unauthenticated request gets a 404.

4. **The wall is server-rendered and its box is sized before its bytes.** Each card is an
   `aspect-[2/3]` box; the w92 poster sits behind a blur as the placeholder and the w342/w500
   poster paints over it. The first four images are eager, the rest lazy. No client JavaScript
   is involved, so there is no hydration step between the first paint and the wall. The caption
   is part of the card's layout, not decoration under it: a fixed two-line title block with the
   `year · type` row pinned to the card's bottom edge, so a title that wraps cannot push its own
   meta row out of line with its neighbours' — the capture asserts a 0px spread per row at 375
   and 900.

5. **Settings is an admin route whose writes re-check the session.** The page calls
   `requireAdmin()`; each server action calls `getSessionUser()` again, because an action is a
   public endpoint and the layout guard does not cover it. Server responses carry only
   `maskSecret` output ("••••1234"), never the plaintext or the ciphertext. A connection test
   returns one plain-language sentence per outcome (answered, rejected key, wrong port,
   unreachable, timeout).

## Measured evidence

From `npm run capture` on the task tree (50/50 assertions, `docs/evidence/capture.md`):

- 15 fixture titles, 30 image requests (blur + full) — 15/15 full posters loaded through
  `/api/img` in Chromium while signed in.
- Every poster box measured 2:3 within 0.01; CLS **0.000** while the wall loaded.
- First four images eager, the other eleven lazy.
- The proxy answered `200 image/jpeg` with `cache-control: private, … immutable`; an anonymous
  browser context got `404`; a non-TMDB path and a traversal path both answered `400`.
- No horizontal overflow on the shelf, the wall, settings **or the install screen** at 375 and
  900 in both themes.
- Settings is captured in both themes at both widths, and the tab order is recorded for `/`
  and `/settings` (5 and 16 stops; the 16 covers both integration forms, every one ringed).
- The connection test's busy state names only the button that was clicked (`Save` /
  `Testing…`), and its answer is one sentence that echoes no key.
- A saved key is shown back as `••••` plus its last four, the field is cleared, and the
  plaintext appears nowhere on the page.
- Setup signs the new admin in and lands on the shelf; `/setup` then 404s while
  `/setup?done=1` still renders the one-time card; `/login` bounces a signed-in browser to
  the shelf.
- `npm test` 104/104; `npm run build` exit 0; `base check` clean (61 files); `base doctor` no
  errors.

Not run: a live TMDB fetch through the real API (no credential is present on this machine).
Both credential shapes are covered by unit tests against a stubbed transport, and the images
are real TMDB files fetched live through the proxy. The docker-compose live-TMDB evidence item
is therefore **unverified** in this session.

## Consequences

- A list snapshot is a new table. The spec's data model listed `media_cache` only; the
  alternative was to overload an `app_setting` key with cache data, which would make the
  glossary's "secrets never land here" distinction do work it should not have to do.
- The settings screen edits one Radarr and one Sonarr row (the first row of each type). The
  table already models multiple instances; a UI for a second 4K instance is lane 2/3 work.
- The connection test deliberately fetches an admin-entered LAN URL. That is the feature, not
  an oversight: Radarr lives on the LAN. It cannot follow a redirect, cannot carry embedded
  credentials, and has a 5-second budget. The council already treats the admin role as
  root-equivalent; this does not widen that. **Accepted risk (audit, 2026-11-18):** because the
  URL is not an allowlist, an admin can point the test at link-local or IMDS addresses and read
  back a status code and the target's self-reported version. Admin-only, bounded, and
  single-operator today; if the instance ever has more than one admin, refuse link-local and
  metadata hosts unless an explicit flag is set.
- **Accepted (audit, 2026-11-18):** after a failed submit that is *not* about the token, the
  correct setup token stays in the field. The client already held it and it is already in the
  container log, so blanking it would cost the operator a re-paste to close a shoulder-surfing
  window at the one screen where the operator is alone with their own terminal.
- The search field filters the wall that is on screen. It does not query TMDB; full search and
  detail pages remain lane 1. The zero-result copy is unchanged and still names the query.

## Alternatives

- **`next/image` with `remotePatterns` for `image.tmdb.org`.** Simpler, but the allowlist would
  be a config entry rather than a tested boundary, and the app would not own the caching
  headers the shelf's first-visit claim depends on.
- **Cache the raw trending response only.** One row, but a title's payload could not be reused
  outside the list, and the wall's order would be coupled to whatever shape the API returned.
- **Credential in `.env` only.** No redeploy to rotate, but it breaks the setup thesis ("keys
  masked after paste") and makes the settings screen a Radarr/Sonarr-only screen.
- **A client-side `onLoad` fade for posters.** A visible improvement in animation, at the cost
  of a client boundary on every card. The placeholder already makes the wall complete before
  the full image lands, which is the property the thesis names.