# Watching changes live

The container runs a **production build**. Editing `src/` changes nothing on `:3000` until the image is
rebuilt, which takes a minute or two and is useless as a way to watch work happen. The live view is a
second, separate process:

```bash
npm run dev:live      # migrate data/dev/requester.db, then next dev on 0.0.0.0:3001
```

Edits then appear in the browser in about a second, keeping scroll position and state, instead of
arriving as a rebuilt container. The production container keeps running beside it, untouched.

**Hot reload needs an allowlist when you browse from another device.** Next blocks its dev resources,
hot reload included, when the browser's origin is not `localhost`, so a LAN, IP or Tailscale name
silently degrades to "only updates when opened on the server itself". `DEV_ALLOWED_ORIGINS` in
`.env.development.local` is where those hostnames go:

```dotenv
DEV_ALLOWED_ORIGINS=media.lan,192.168.1.20
```

Comma separated, hostname only: a scheme, a path or a `:port` pasted from the URL bar is stripped for
you, and a change takes effect on restart. Verified by editing a heading and watching the page change
without a reload, over a tailnet name rather than localhost.

## What stays separate, and why

| | Production container | Live dev view |
| --- | --- | --- |
| Command | `docker compose up -d` | `npm run dev:live` |
| Port | `3000` | `3001` |
| Config | `.env` | `.env` + `.env.development.local` |
| Database | `data/requester.db` | `data/dev/requester.db` |
| Code | built image | your working tree, unrebuilt |

All four matter:

- **Database.** Two writers on one SQLite file do not coexist. Pointing the dev server at
  `data/requester.db` would corrupt sessions at best and give you `SQLITE_CANTOPEN` at worst, which is
  the Docker Desktop symptom documented in the runbook.
- **Cookies.** Cookies are scoped to a host and ignore the port, so `host:3000` and `host:3001` share a
  cookie jar. Signing in to the dev view would evict your production session. Give the dev view a
  different *hostname* — a LAN name, a Tailscale MagicDNS name, or `127.0.0.1` against a production
  `localhost`.
- **Origin.** That hostname must also be in `TRUSTED_ORIGINS` in `.env`, or the dev sign-in POST is
  refused with `403 INVALID_ORIGIN` while the form claims the password is wrong. See
  `docs/ops/proxy.md`.
- **Build output.** Next 16 keeps `next dev`'s output in `.next/dev/` and the build's in `.next/`, so
  they no longer fight: `npm run capture` can run with the live view up. Measured on `next 16.4.6` — a
  full build and capture with the dev server running, then an edit was still picked up. The detail is in
  `docs/notes/next-16.md`.

## Schema changes

`npm run dev:live` applies migrations **before** it starts. A task that adds one needs no manual step:
restart the dev server, it migrates `data/dev/requester.db` first, and the startup log says
`migrations applied to ./data/dev/requester.db`. The script refuses to start if `DATABASE_PATH` is unset
or names the production file, because the alternative is migrating `data/requester.db` while the
container holds it open.

That is not politeness. The dev database outlives the schema — it is created once and never rebuilt — so
without the migration, the moment a task reads a new table the home page answers 500 with
`no such table: shelf` while `/api/health` still reports 200. That is precisely how the live view was down
for the whole of task 3. The health probe now counts applied migrations, so a schema that is behind
reports 503 `database schema is not current` instead of healthy.

## First run

There is nothing to type. With `DEV_AUTO_LOGIN=1` in `.env.development.local` the dev server creates a
local admin on first request and signs the browser in as it, so opening `http://<dev-host>:3001` lands
straight on the shelf and stays signed in.

That is deliberate: the dev server exists to watch a change arrive, and the real first-run flow is
covered by tests and by `npm run capture` against the production build. The startup banner says so —
it does **not** print a setup token while this is on, because creating an admin there would take the
dev account's place and leave the sign-in route with nothing to sign in as.

To exercise `/setup` and `/login` in the dev view instead, all three of these, in order:

1. comment `DEV_AUTO_LOGIN` out of `.env.development.local`;
2. delete `data/dev/requester.db`;
3. restart the dev server.

The token prints on that restart and not before: it is only issued while no account exists, so
commenting the variable out on its own leaves the dev admin in place and just drops you on `/login`.

```bash
npm run dev:live 2>&1 | tee /tmp/requester-dev.log
```

Signing out does not stick while auto sign-in is on — `/login` signs you straight back in — so the
button is hidden in that mode rather than offered and quietly undone. `/setup` redirects to the dev
view for the same reason: no token is issued while this is on, and creating an admin there would
displace the dev account.

If a dev database already holds a different account, `/login` says which of the two failures happened
and gives the way back: stop the dev server, delete the database file it names, and start it again.
Deleting it while the server runs changes nothing, because SQLite keeps the handle open.

**The trade-off is real.** Anyone who can reach port 3001 gets an admin session on
`data/dev/requester.db`. That database holds nothing you care about, and the port belongs on a trusted
network — a tailnet, a LAN, or the machine itself. Never publish it; it is a second listener beside the
production one.

Auto sign-in also **refuses to run unless `DATABASE_PATH` is set and does not name the production
file.** Left unset, the app falls back to `./data/requester.db` outside production — the very host file
`compose.yaml` mounts as the container's real database — and the feature switches itself off rather
than minting a public admin password there. That is why the variable is not optional in
`.env.development.example`.

The dev account persists in `data/dev/requester.db` across restarts. Delete that file to start over and
the next request recreates it. `npm run db:migrate` with `DATABASE_PATH` set applies migrations to a
database outside Docker; the container does this for itself on boot.

## What the live view is not

It is not evidence. `next dev` renders unminified, with development overlays and React's strict-mode
double render, so it is the wrong surface for judging pixel output or performance, and it is not what
`npm test`, `npm run build` or `npm run capture` measure. Watch on `:3001`; take the score from the
production build.

## Progress pings

`npm run notify` posts a line, and a screenshot, to a Discord webhook:

```bash
npm run notify -- "Task 3: poster wall renders real TMDB artwork" docs/evidence/wall-900-dark.png
npm run notify -- "Task 3: proxy rejection logged" none
npm run notify -- "Task 3 started"
```

Point it at a **900-wide** render. The 375-wide ones are the mobile requirement check and read as a
phone column in a chat window; the desktop capture is what shows the layout.

With no image given it attaches the newest `*-900-*.png` in `docs/evidence/` — **newest, not
current** — so a bare `npm run notify -- "message"` still arrives with a picture, but that picture is
only as fresh as the last capture. Re-run `npm run capture` before pinging about a visual change, or
name the file explicitly. The stdout line names what was attached, so a wrong image is visible rather
than inferred. When capture has written both themes in the same second, dark wins the tie.

Pass **`none`** as the second argument for a text-only ping. A backend change has no screenshot to
show, and without the opt-out the default would attach whatever render happens to be newest.

The image is the second positional argument, not a flag: `npm run` claims `--image` for itself and
drops it, which silently turns the attachment into message text. Any other `--option` is refused with
the usage line rather than posted, and `--help` prints that line without needing a webhook.

A missing file says so by name — `Image not found: <path>` — and points at `npm run capture`. A path
with no extension reports the path and the accepted types instead of guessing at the last character.

It needs `DISCORD_WEBHOOK_URL` in `.env` (Discord: Server Settings → Integrations → Webhooks). Treat that
URL as a password: anyone holding it can post to the channel. With the variable unset the script exits 1
and says so, so it is safe to call from a pipeline that may not have it configured.

The message text is sent verbatim, so a literal `@everyone` in it pings the whole channel.