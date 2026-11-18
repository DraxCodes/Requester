# Watching changes live

The container runs a **production build**. Editing `src/` changes nothing on `:3000` until the image is
rebuilt, which takes a minute or two and is useless as a way to watch work happen. The live view is a
second, separate process:

```bash
npm run dev:live      # next dev on 0.0.0.0:3001, hot reload
```

Edits then appear in the browser in about a second, keeping scroll position and state, instead of
arriving as a rebuilt container. The production container keeps running beside it, untouched.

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
- **Build output.** `next dev` and `next build` write to `.next/` and will fight. Do not run the capture
  harness while the dev server is up; stop one before starting the other.

## First run

The dev database starts empty, and an empty database has no admin, so the app sends you to `/setup`.
The setup token is printed to the dev server's own stdout on boot:

```bash
npm run dev:live 2>&1 | tee /tmp/requester-dev.log
```

Copy the token from that output, open `http://<dev-host>:3001`, and create the admin. The account is
then stored in `data/dev/requester.db` and persists across dev restarts. Delete that file to start over.

`npm run db:migrate` with `DATABASE_PATH` set applies migrations to a database outside Docker; the
container does this for itself on boot.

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