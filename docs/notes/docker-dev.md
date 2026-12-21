# Docker dev view (`dev` profile)

Written 2026-11-27 against Docker 29.9.3, Compose v5.7.0, Next 16.4.6 (Turbopack) and Docker
Desktop on Windows.

`compose.yaml` has a second service, `dev`, behind the `dev` profile. It serves the working tree
on `:3001` with hot reload. Use `npm run dev:docker`; the shape of the command is the lesson.

## Why not a bind mount

Docker Desktop does not forward inotify events from a host bind mount into the container.
Turbopack watches events only (Next.js issue #80665), so a host edit changed the file in the
container but triggered no rebuild. Measured: after editing the empty-state sentence, `:3001`
served the old page and the log had no `Compiling` line.

`--webpack` with `WATCHPACK_POLLING=true` is the usual workaround, and it does not work under
Next 16 here: webpack pulls `better-sqlite3` and `@node-rs/argon2` into the instrumentation/browser
compilation (`Can't resolve 'fs'`, `Can't resolve '@node-rs/argon2-wasm32-wasi'`).
`serverExternalPackages` does not cover that compilation. Do not retry it without testing both
modules on a cold start.

## What works

Compose Watch `action: sync` writes the change inside the container's own filesystem. Turbopack
sees a normal inotify event and recompiles. Verified end to end: edit the empty-state sentence,
read it back from `:3001`, revert, read the original back, no restart.

- `docker compose up -d --build` alone does **not** sync. It serves the source copied into the
  image at build time.
- `docker compose up -d --watch` is rejected: `--detach cannot be combined with ... --watch`.
- The watcher is foreground, so `npm run dev:docker` wraps
  `docker compose --profile dev up --build --watch dev`.
- `package.json` and `package-lock.json` have their own `action: rebuild` rules in `compose.yaml`;
  everything else is a file sync.

## Volumes

`dev-data` holds `/dev-data/requester.db`, deliberately not `/data/requester.db`: both
`scripts/dev-live.mjs` and `devAutoLoginEnabled` refuse the production path, and `/data` is the
production mount. `dev-next` holds `.next`, so a production build in the same checkout and the
container do not share it.

## Stale `dev-next` causes an infinite HMR reload loop

Because `dev-next` persists `/app/.next` across image rebuilds (`npm run dev:docker:update`),
Turbopack kept old chunk lists and HMR graph state (seen at **675 MB** with bootstrap chunks dated
days earlier than the container's source). On page load, the browser sent `turbopack-subscribe` for
a stale chunk (e.g. `static/chunks/_1anvha4rlo79g._.js`), Turbopack replied with
`{"type":"restart"}`, and the client hard-reloaded in a tight loop (~3 reloads/sec forever).

`scripts/dev-live.mjs` now removes `.next/dev` on every startup (`clearDevCache()`, leaving the
`/app/.next` volume mount point itself intact) after checking the database guard and applying
migrations, before spawning `next dev`. Cold compile takes under a second and prevents stale
Turbopack graph state from surviving rebuilds or restarts.

## Updating the dev snapshot

The image bakes the source, so a committed feature is **not** on `:3001` by itself. With no
watcher attached, run:

```bash
npm run dev:docker:update     # docker compose --profile dev up -d --build dev
```

It builds `requester-dev:local` and recreates the container; `dev:live` runs the migrations on
boot and `dev-data` keeps the dev database. The build happens before the recreate, so a failed
build leaves the running container alone. The user works in this instance — update it alongside
`requester` on `:3000` whenever a feature lands, and check it afterwards (health route, the new
screen) before calling the feature done.