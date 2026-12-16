<div align="center">

# Requester

**Ask for it. It's on its way.**

A self-hosted request app for the household's film and TV library.<br>
Search TMDB, ask for a title, and watch it land in Radarr and Sonarr.

[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![SQLite + Drizzle](https://img.shields.io/badge/SQLite-Drizzle-003B57?style=flat-square&logo=sqlite&logoColor=white)](https://orm.drizzle.team)
[![Docker](https://img.shields.io/badge/Docker-ready-2496ED?style=flat-square&logo=docker&logoColor=white)](https://docs.docker.com)
[![MIT](https://img.shields.io/badge/license-MIT-F5B83D?style=flat-square)](LICENSE)

</div>

![Requester's home screen: a dark shelf of film posters under the heading "What are we watching next?"](docs/screenshots/browse-dark.webp)

## Why this exists

Most request tools assume a power user at a desktop. Requester assumes a household: a phone in one
hand, a title someone half-remembers, and one question — *can we watch it?*

It is deliberately small. One container, one SQLite file, no background workers, no paid services,
no public sign-up. You run it beside Radarr and Sonarr; it does the asking and the waiting, and they
do the downloading.

> **Status:** early (`0.1.0`), built for a real household. The schema and internals may still move.
> Issues and pull requests are welcome.

## What it does

### Find something worth watching

The shelf is built from TMDB: **popular this week**, **films in cinemas soon** and **airing this
week**, with an All / Films / Series filter and search over the whole catalogue. Browse also has
genre pages — popular, top rated, coming soon and hidden gems for films and series — and
**seasonal collections** (Christmas, Halloween, Valentine’s, Summer) that open around their
season. Open a title for its cast, trailer, seasons and episodes.

Every title page ends with three discovery rails: **more like this**, **more with the lead actor**
and **more from the director** — or, for a series, its creator. Each rail is its own cached list, so
one slow endpoint costs one rail rather than the page.

Posters are proxied by the app itself, kept in fixed 2:3 boxes with a blur placeholder, so the shelf
reads as a complete wall before the images land — and never shifts under a thumb.

### Ask once

One **Ask for it** button. Films become Radarr requests; series become Sonarr requests, with the
quality profile and root folder you configured. The chip flips in place — *On its way*,
*Downloading*, *Ready to watch* — and a failed request offers **Try again** instead of a dead end.

Every request is recorded per user and listed newest first, so the household can see who asked for
what, and what is already on its way.

### Television, properly

A series page shows every season as its own cover, in number order, with Specials last. A season page
gives each episode a still, air date, runtime and a synopsis excerpt that ends on a word. Every
episode has its own page with the full synopsis and previous/next navigation.

A season fetched before an episode aired is rechecked once after air — throttled to one attempt per
15 minutes, so a synopsis TMDB never provides cannot become a request loop.

### Admin without the ceremony

TMDB, Radarr and Sonarr credentials are entered once in **Settings**, encrypted at rest with
AES-256-GCM and shown back only as `••••cdef`. There is a connection test for each Radarr and Sonarr
instance.

Accounts are created by an admin. There is no public sign-up route, no invite flow to leak, and no
email dependency. Admins can set roles and ban accounts; the previous session is refused on the next
request. The instance block reports the running version, database, schema state, and — if you point
it at a release manifest — whether a newer version exists. It never updates itself.

### Built to sit quietly on a shelf

- One Docker image, non-root, **read-only root filesystem**, all capabilities dropped
- SQLite in WAL mode on a single mounted volume; migrations run before the server starts
- `/api/health` for a readiness probe
- `npm run backup` writes a consistent gzipped dump with `VACUUM INTO` and keeps the last 14
- Copy-paste proxy recipes for nginx, Nginx Proxy Manager and Caddy
- A setup token printed once to the container log; `/setup` 404s forever after the first admin

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/browse-dark.webp" width="430" alt="Browse, dark theme"><br><sub><b>Browse</b> — the shelf, dark (the default)</sub></td>
    <td width="50%"><img src="docs/screenshots/browse-light.webp" width="430" alt="Browse, light theme"><br><sub><b>Browse</b> — the same shelf in light</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/title-dark.webp" width="430" alt="A title page with poster, Ask for it button, cast and facts"><br>
      <img src="docs/screenshots/title-rails-dark.webp" width="430" alt="Three discovery rails: More like this, More with Tom Holland and More from Jon Watts"><br><sub><b>Title</b> — one ask button, the cast and what to watch next</sub></td>
    <td><img src="docs/screenshots/season-dark.webp" width="430" alt="A season page with cover art and episode rows"><br><sub><b>Season</b> — cover art, stills, dates and synopses</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/episode-dark.webp" width="430" alt="An episode page with banner still, number, air date and synopsis"><br><sub><b>Episode</b> — its own page and full synopsis</sub></td>
    <td><img src="docs/screenshots/requests-dark.webp" width="430" alt="The requests list with status chips"><br><sub><b>Requests</b> — status in plain language, retry in place</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/admin-light.webp" width="430" alt="Administration overview with health, three request counts, a status rule and an eight-week chart"><br><sub><b>Admin</b> — health, counts and eight honest weeks</sub></td>
    <td><img src="docs/screenshots/browse-mobile-dark.webp" width="235" alt="Browse at 375 pixels wide"><br><sub><b>Mobile</b> — the same shelf at 375px</sub></td>
  </tr>
</table>

## Quick start

Requires Docker with Compose. For local development, Node 22+. You will also need a TMDB API key and
at least one of Radarr or Sonarr on your network — Requester asks; they download.

```bash
git clone https://github.com/DraxCodes/Requester.git
cd Requester
cp .env.example .env
```

Generate the two secrets — run this twice, once for each line in `.env`:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set `BETTER_AUTH_SECRET` and `ENCRYPTION_KEY`, and set `BASE_URL` to the exact public origin you will
use. Then:

```bash
docker compose up -d --build
docker compose logs requester
```

The log ends with a banner containing the one-time setup token. Open `/setup`, paste it, and create
the admin account. The route closes forever afterwards, and the token rotates on every restart until
an admin exists.

That is the whole install: **setup → shelf**. Add your TMDB, Radarr and Sonarr keys in **Settings**
when you are ready; the empty state links straight there.

### Behind a reverse proxy

Set `BASE_URL` to the outside `https://` origin and make the proxy forward `Host` and
`X-Forwarded-Proto`. If the app is also reachable by a LAN or Tailscale name, add that origin to
`TRUSTED_ORIGINS`, or sign-in will be refused with `403 INVALID_ORIGIN` even with a correct password.

Ready-made blocks: [nginx, Nginx Proxy Manager and Caddy](docs/ops/proxy.md).

## Configuration

All configuration is environment variables, read by Compose from `.env`.

| Variable | Required | Purpose |
| --- | --- | --- |
| `BASE_URL` | yes | The public origin. Secure cookies are derived from it; it must match the address in the browser. |
| `BETTER_AUTH_SECRET` | yes | Signs session cookies. Rotating it signs everyone out. A 32-byte hex string. |
| `ENCRYPTION_KEY` | yes | AEAD key for stored API keys. If lost, stored keys must be re-entered. Keep it out of `./data`. |
| `TMDB_API_KEY` | no | v4 read token or v3 key for headless/seeded installs. The Settings screen is the normal home; a saved key wins. |
| `TRUSTED_ORIGINS` | no | Extra origins allowed to POST to auth endpoints, comma separated. |
| `UPDATE_MANIFEST_URL` | no | A JSON file `{"version":"1.5.0"}` checked at most once a day. Unset means "not checked". |
| `DISCORD_WEBHOOK_URL` | no | Webhook used by `npm run notify` for development progress pings. Treated as a password. |
| `APP_PORT` | no | Host port for Compose. Default `3000`. |
| `APP_VERSION` | no | Version string baked into the image. Default `local`. |
| `DATABASE_PATH` | no | Container path to the SQLite file. Default `/data/requester.db`. |

The data volume is `./data` on the host. Backups go to `./data/backups/`.

## Local development

```bash
npm install
cp .env.example .env                        # the two secrets
cp .env.development.example .env.development.local
npm run dev:live
```

`dev:live` migrates its own database (`data/dev/requester.db`) and serves the working tree on
`:3001`, beside the production container on `:3000`. It refuses to start if `DATABASE_PATH` points at
the production file, because two SQLite writers on one file is a bad afternoon.

### Watch changes live in Docker

The production container does not hot reload. The live view is a separate Compose profile instead:

```bash
npm run dev:docker
```

It serves the working tree on `:3001` with hot reload, its own `dev-data` volume and auto sign-in, so
opening `http://localhost:3001` lands on the shelf. Compose Watch syncs edits into the container,
because Docker Desktop does not forward file events through a bind mount. Viewing from another
device? Put the address you use in `.env`:

```dotenv
DEV_BASE_URL=http://192.168.1.20:3001
DEV_ALLOWED_ORIGINS=192.168.1.20
```

The Docker dev view is admin access without a password on a throwaway database: trusted networks only,
never published. The production service on `:3000` is untouched. Full detail:
[docs/ops/live-dev.md](docs/ops/live-dev.md).

| Command | What it does |
| --- | --- |
| `npm run dev:live` | Migrate the dev database, then `next dev` on `:3001` |
| `npm run dev:docker` | Build, start and watch the containerised live view on `:3001` |
| `npm test` | Vitest: unit, guard, session, SSRF and rendering tests |
| `npm run build` | Production build (also runs the TypeScript check) |
| `npm run typecheck` | `tsc --noEmit` on its own |
| `npm run capture` | Seed a disposable database, build, start on `:3100`, drive the real app in Chromium and write screenshots + assertions to `docs/evidence/` |
| `npm run seed` | Seed a database with deterministic fixtures |
| `npm run db:generate` | Generate a Drizzle migration after a schema change |
| `npm run backup` | Write a gzipped `VACUUM INTO` dump |
| `npm run notify` | Post a progress message and an evidence screenshot to Discord |

`npm run capture` needs Playwright's Chromium once: `npx playwright install chromium`. It is the
project's visual regression net — it asserts layout, keyboard order, empty/error states and the
first-run flow, not just pixel presence.

## How it is built

- **Next.js 16** App Router, React Server Components, server actions; TypeScript strict.
- **SQLite** via Drizzle ORM and `better-sqlite3`, WAL mode, no abstraction layer in front of SQL.
- **Better Auth** with the Drizzle adapter, argon2id, server-side sessions, credentials only.
- **Tailwind CSS 4** with a small vendored shadcn-style primitive set; one variable font (Geist).
- **TMDB** behind a server-only client and cache; all poster bytes through `/api/img/[...path]`,
  which only accepts TMDB URLs.
- **AES-256-GCM** for every stored API key, with masked DTOs so plaintext never reaches the browser.

Secrets never cross to a client component. The auth guard lives in one layout, and a test fails if a
route under it is added without the guard.

## Documentation

The project keeps its operational and design record in the repository:

- [Runbook](docs/ops/runbook.md) — install, backup, restore, update, troubleshooting
- [Reverse proxy recipes](docs/ops/proxy.md) — nginx, Nginx Proxy Manager, Caddy
- [Architecture decisions](docs/adr/) — skeleton shape, design tokens, metadata and image proxy
- [Working notes](docs/notes/) — versions, traps and environment quirks worth not rediscovering
- [Glossary](GLOSSARY.md) — the words the UI, tests and code use
- [Spec and council records](.scratch/requester/) — how the lanes were decided and gated

## Security

- No public sign-up. The first admin comes from a single-use token printed to the container log;
  only its hash is stored, and the row is deleted when the admin exists.
- Integration keys are encrypted at rest and masked in every response. They are never logged.
- The image proxy requires a session and only fetches from TMDB's image hosts.
- The container runs non-root with a read-only root filesystem, no Docker socket and no host mounts
  beyond `./data`.
- Sessions are server-side and revocable; a banned account's next request is refused.

Please do not open a public issue containing a key, token, database dump or private hostname. Report
non-sensitive defects through GitHub Issues.

## License

[MIT](LICENSE) © 2026 Joel Parkinson.

Requester is not affiliated with Radarr, Sonarr or TMDB. This product uses the TMDB API but is not
endorsed or certified by TMDB. Poster artwork and metadata belong to their respective owners.