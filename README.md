<div align="center">

<img src="docs/branding/hero-banner.png" width="100%" alt="Requester — Self-hosted film and TV request app for Radarr, Sonarr, and Plex" />

<br />

<img src="docs/branding/logo.png" width="76" alt="Requester logo" />

# Requester

**Ask for it. It's on its way.**

A fast, calm, self-hosted request app for the household's film and TV library.<br />
Search TMDB, ask for a title, and watch it land in Radarr, Sonarr, and Plex.

[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![SQLite + Drizzle](https://img.shields.io/badge/SQLite-Drizzle-003B57?style=flat-square&logo=sqlite&logoColor=white)](https://orm.drizzle.team)
[![Docker](https://img.shields.io/badge/Docker-ready-2496ED?style=flat-square&logo=docker&logoColor=white)](https://docs.docker.com)
[![Tests](https://img.shields.io/badge/tests-842_passing-22c55e?style=flat-square)](tests)
[![MIT](https://img.shields.io/badge/license-MIT-F5B544?style=flat-square)](LICENSE)

</div>

---

## Why Requester?

Most request tools assume a power user at a desktop. Requester assumes a household: a phone in one hand, a title someone half-remembers, and one question — *can we watch it?*

It is deliberately small. One container, one SQLite file, zero background workers, zero paid services, zero public sign-up. You run it beside Radarr, Sonarr, and Plex; it does the asking and the waiting, and they do the downloading and streaming.

---

## Features at a glance

### Discover fast, on any screen
- **Just added rail** — leads the home shelf with the newest titles already in your Plex library, so there is always a reason to open the app even when nobody is requesting anything.
- **TMDB browse & collections** — popular this week, films in cinemas soon, airing this week (filtered to drop daily soaps, talk, news, and reality noise), full **genre pages**, and **seasonal collections** (Christmas, Halloween, Valentine's, Summer).
- **Sharper search** — relaxed fallback queries for half-remembered titles, plus **All / Films / Series**, **Relevance / Newest / Oldest**, and **Hide on Plex** filters right in the URL.
- **Relevant title rails** — *More like this* uses TMDB recommendations (falling back to similar only when empty), and *More with …* filters out talk-show, news, reality, and unbilled guest appearances so actors actually show their films and series.
- **Mobile-first navigation** — fixed bottom tab bar (`Shelf` · `Browse` · `Requests`) on phones so primary views are always one thumb away.
- **Dark, Light & System themes** — SSR cookie-backed theme toggle inside the account menu (`dark` default, zero flash on load).
- **Fast proxied artwork** — single poster fetch per card inside fixed `2:3` boxes (zero layout shift), served through a session-gated `/api/img/` proxy with a bounded SHA-256 disk cache (`500` entries / `~60 MB`, atomic writes, oldest-mtime eviction).

### Ask once, trust the status
- **One Ask button** — films go to Radarr; series (whole show or individual seasons) go to Sonarr with the configured quality profile and root folder.
- **Truthful chips & live progress** — soft, non-button status pills with unified colour coding (**green dot** for `On Plex` / `Ready to watch`, **amber dot** for `In Radarr` / `On its way`, red for failures), live download percentage & ETA, honest *"waiting for Plex scan"* sublines, inline cancel confirmation, and in-place retry.
- **Watch on Plex** — owned titles link straight out to Plex search so family members can jump directly from Requester to playback.
- **Reconciled Requests view** — URL-linked `All`, `Still coming` (including titles already tracked in arr), `Ready`, and `Mine` views with counts and sort orders (*Newest*, *Oldest*, *Needs attention first*).

### Television, properly
- Series pages display every season cover in order (Specials last) and hide stale whole-series scope copy when every season is already owned.
- Season pages list episode stills, air dates, runtimes, word-boundary synopsis excerpts, per-season ask controls, and unified green `On Plex` episode pills.
- Episode pages feature a `Series / Season N` breadcrumb, full synopsis, previous/next navigation, and live episode availability status.
- Trailers sit inside lazy `<details>` disclosures so YouTube never loads until tapped.

### Disk-aware approval gate & quality presets
- **Capacity probe** — reads `/api/v3/diskspace` from Radarr and Sonarr for the exact configured root folders.
- **Size estimates & storage floor** — warns before crossing your configured free-space floor and offers smaller existing quality profiles.
- **Approval queue** — per-media-type absolute GB and %-of-free-space thresholds plus auto-approve switches route oversized asks to an admin **Waiting for you** queue on `/requests`.
- **Quality profile presets** — one-click provisioning for `720p · efficient`, `1080p · efficient`, and `1080p · best` without overwriting existing profiles.
- **Alerts webhook** — optional encrypted webhook (Discord, ntfy, Gotify) fired once when a request becomes ready to watch, with a real test button.

### Admin without the ceremony
- **Overview** — past-tense health verdict covering TMDB, Radarr, Sonarr, **Plex**, **Alerts webhook**, and database schema state; comma-formatted stats; unified status labels (`Waiting on you`, `Failed`); 8-week honest chart; update manifest check (read-only, never self-updates).
- **Integrations** — AES-256-GCM encrypted credentials shown back only as `••••cdef`, connection tests, **Plex removal**, synced status feedback, **Request defaults** (quality profiles & root folders) right inside Integrations, storage capacity & floor, approval thresholds, and alerts.
- **Accounts** — no public sign-up. Create accounts with **role selection**, change **your own password**, reset other users' passwords, ban/unban, **revoke active sessions** (*Sign out other devices* / *Sign out devices*), and **delete accounts** with self/last-admin protection and preserved historical requests.
- **Media Vault** — SQLite-backed library breakdown (`Films`, `Series`, `Episodes`, `Plays this week`), clickable genre bars, recently added list, and top-level **Refresh** control beside the last-read timestamp.

---

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/browse-dark.png" width="440" alt="Home shelf in dark theme"><br><sub><b>Home shelf (dark)</b> — Just added from Plex, TMDB rails, unified green <i>On Plex</i> badges</sub></td>
    <td width="50%"><img src="docs/screenshots/browse-light.png" width="440" alt="Home shelf in light theme"><br><sub><b>Home shelf (light)</b> — SSR cookie-backed light theme with zero flash</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/search-dark.png" width="440" alt="Search results with filters"><br><sub><b>Search</b> — URL-backed All / Films / Series, Hide on Plex, and Sort controls</sub></td>
    <td><img src="docs/screenshots/requests-dark.png" width="440" alt="Requests list with pill chips"><br><sub><b>Requests</b> — reconciled tab counts, softened status pills, honest Plex-scan subline</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/title-dark.png" width="440" alt="Title detail page"><br><sub><b>Title</b> — crisp poster, one ask button, facts, genres, and cast rail</sub></td>
    <td><img src="docs/screenshots/title-rails-dark.png" width="440" alt="Discovery rails on title page"><br><sub><b>Discovery rails</b> — TMDB recommendations, lazy trailers, filtered cast credits</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/season-dark.png" width="440" alt="Season page with episodes"><br><sub><b>Season</b> — wider layout, cover banner, and unified green episode status pills</sub></td>
    <td><img src="docs/screenshots/episode-dark.png" width="440" alt="Episode page with breadcrumb and availability"><br><sub><b>Episode</b> — series/season breadcrumb, availability badge, prev/next nav</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/admin-light.png" width="440" alt="Administration overview in light theme"><br><sub><b>Admin overview</b> — unified health (incl. Plex &amp; Alerts), stats, and 8-week chart</sub></td>
    <td><img src="docs/screenshots/vault-dark.png" width="440" alt="Media vault"><br><sub><b>Media vault</b> — Refresh at top, formatted library stats, clickable genre bars</sub></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="docs/screenshots/browse-mobile-dark.png" width="240" alt="Mobile shelf with bottom navigation bar"><br><sub><b>Mobile (390px)</b> — fixed bottom navigation bar for one-handed browsing</sub></td>
  </tr>
</table>

---

## Quick start

Requires **Docker with Compose** (Node 22+ for local development). You will also need a TMDB API key and at least one of Radarr or Sonarr on your network.

```bash
git clone https://github.com/DraxCodes/Requester.git
cd Requester
cp .env.example .env
```

Generate the two required secrets — run this twice, once for `BETTER_AUTH_SECRET` and once for `ENCRYPTION_KEY`:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set `BASE_URL` to the exact public origin you will use, then start the container and read the one-time setup token:

```bash
docker compose up -d --build
docker compose logs requester
```

Open `/setup`, paste the 64-hex token from the logs, and create your admin account. `/setup` returns `404` forever afterwards, and the token rotates on every restart until the first admin exists.

Configure **TMDB**, **Plex**, **Radarr**, **Sonarr**, **Request defaults**, **Storage floor / Approval thresholds**, and **Alerts** inside **Admin → Integrations**.

### Behind a reverse proxy

Set `BASE_URL` to the outside `https://` origin and forward `Host` and `X-Forwarded-Proto`. If the app is also reachable by a LAN or Tailscale address, add it to `TRUSTED_ORIGINS` (comma separated) to avoid `403 INVALID_ORIGIN` on sign-in.

Copy-paste blocks: [nginx, Nginx Proxy Manager, and Caddy](docs/ops/proxy.md).

---

## Configuration

All configuration is environment variables read by Compose from `.env`:

| Variable | Required | Purpose |
| --- | --- | --- |
| `BASE_URL` | yes | Exact public origin. Secure cookies are derived from it. |
| `BETTER_AUTH_SECRET` | yes | Signs session cookies (32-byte hex). Rotating signs everyone out. |
| `ENCRYPTION_KEY` | yes | AES-256-GCM key for stored API keys/tokens (32-byte hex). Keep out of `./data`. |
| `TMDB_API_KEY` | no | Optional headless v4 read token or v3 key; a key saved in Settings wins. |
| `TRUSTED_ORIGINS` | no | Extra origins allowed to POST to auth endpoints, comma separated. |
| `UPDATE_MANIFEST_URL` | no | Static JSON `{"version":"1.5.0"}` checked at most once daily. |
| `DISCORD_WEBHOOK_URL` | no | Dev webhook used by `npm run notify` for progress pings. |
| `APP_PORT` | no | Host port for Compose. Default `3000`. |
| `APP_VERSION` | no | Version baked into the image. Default `local`. |
| `DATABASE_PATH` | no | Container path to SQLite file. Default `/data/requester.db`. |

Data lives in `./data`; backups go to `./data/backups/`; proxied TMDB artwork caches alongside the DB in `img-cache/` (with fallback to the OS temp dir if read-only).

---

## Local development

```bash
npm install
cp .env.example .env
cp .env.development.example .env.development.local
npm run dev:live            # local next dev on :3001 with its own data/dev/requester.db
```

Or run the containerised live dev view beside the production container on `:3000`:

```bash
npm run dev:docker          # foreground Compose Watch on :3001
npm run dev:docker:update   # durable rebuild/restart of requester-dev on :3001
```

> The Docker dev view uses auto sign-in without a password on a separate `dev-data` volume — **trusted networks only, never expose publicly.** See [docs/ops/live-dev.md](docs/ops/live-dev.md).

### Useful commands

| Command | Purpose |
| --- | --- |
| `npm run verify` | Run `typecheck`, full `vitest` suite (842 tests), and `next build` |
| `npm test` | Run Vitest unit, security, session, SSRF, and render tests |
| `npm run typecheck` | Run `tsc --noEmit` |
| `npm run build` | Production Next.js build |
| `npm run capture` | Seed a disposable DB, build, run standalone on `:3100`, verify + screenshot in Chromium |
| `npm run db:generate` | Generate a Drizzle migration after a schema change |
| `npm run db:migrate` | Apply pending SQLite migrations |
| `npm run backup` | Write a consistent gzipped `VACUUM INTO` dump (retains last 14) |

---

## Security & container hardening

- **No public sign-up** — first admin requires a rotating single-use setup token (only its hash is stored).
- **Encrypted secrets** — TMDB, Plex, Radarr, Sonarr, and Alerts credentials are encrypted at rest with AES-256-GCM and masked in every response.
- **Session-gated image proxy** — `/api/img/[...path]` rejects anonymous callers with `404`, only reconstructs validated TMDB URLs, refuses redirects, enforces byte limits, and caches safely via SHA-256 filenames.
- **Strict headers & hardened runtime** — non-root UID `1001`, **read-only root filesystem**, all Linux capabilities dropped, `no-new-privileges`, strict CSP (`frame-src https://www.youtube-nocookie.com`), `X-Frame-Options: DENY`, `nosniff`.
- **Revocable server-side sessions** — admins can ban accounts, delete accounts, or sign out active devices immediately.

Please do not open public issues with keys, tokens, database dumps, or private hostnames.

---

## Architecture & documentation

- **Stack:** Next.js 16 App Router (RSC + Server Actions) · TypeScript strict · SQLite (`better-sqlite3`, WAL mode) + Drizzle ORM · Better Auth (argon2id) · Tailwind CSS 4 + Geist
- [Operations runbook](docs/ops/runbook.md) — install, backup, restore, update, troubleshooting
- [Reverse proxy recipes](docs/ops/proxy.md) — nginx, Nginx Proxy Manager, Caddy
- [Live Docker dev](docs/ops/live-dev.md) — side-by-side `:3000` / `:3001` setup
- [ADRs](docs/adr/) — skeleton shape, design tokens, metadata & image proxy, admin panel
- [Working notes](docs/notes/) — version quirks and hard-won debugging notes
- [Glossary](GLOSSARY.md) — domain vocabulary shared by UI, tests, and code

---

## License

[MIT](LICENSE) © 2026 Joel Parkinson.

Requester is not affiliated with Radarr, Sonarr, Plex, or TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB. Poster artwork and metadata belong to their respective owners.
