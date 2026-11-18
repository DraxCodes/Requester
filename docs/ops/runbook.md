# Runbook

## First install

```bash
git clone <repo> requester && cd requester
cp .env.example .env
```

Generate the two secrets and paste them into `.env`:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Run it twice — once for `BETTER_AUTH_SECRET`, once for `ENCRYPTION_KEY`. Set `BASE_URL` to the
public `https://` URL you will actually use.

```bash
docker compose up -d --build
docker compose logs requester
```

The logs contain a setup token in a banner:

```
================================================================
 Requester is not set up yet.
 Open https://requester.example.com/setup and paste this token:

   <64 hex characters>

 It is shown only in this container's logs and rotates on restart
 until the first admin account exists.
================================================================
```

Open `/setup`, paste it, create the admin account. The route 404s afterwards. The token rotates on
every restart while no admin exists, so a leaked log line from an abandoned install is worthless.

## Secrets

| Variable | Meaning | If lost |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | Signs session cookies | Everyone is signed out; set a new one and carry on |
| `ENCRYPTION_KEY` | AES-256-GCM for stored integration keys | Stored Radarr/Sonarr/TMDB keys become unreadable and must be re-entered |

Keep `ENCRYPTION_KEY` somewhere other than `./data` — a backup of the database alone cannot restore
the secrets inside it.

## Backup

```bash
docker compose exec requester node scripts/backup.mjs
```

Writes `./data/backups/requester-<timestamp>.db.gz` using `VACUUM INTO`, so it is consistent while
the app is running, and keeps the last 14. Schedule it on the host:

```cron
15 3 * * * cd /srv/requester && docker compose exec -T requester node scripts/backup.mjs >> /var/log/requester-backup.log 2>&1
```

### If the backup cannot open the database

On Docker Desktop for Windows or macOS the database lives on a bind mount that will not let a second
process open it while the app holds it. SQLite reports `SQLITE_CANTOPEN` ("unable to open database
file") and the script now prints the remedy. Take the dump with the app stopped:

```bash
docker compose stop requester
docker compose run --rm --no-deps --entrypoint node requester scripts/backup.mjs
docker compose start requester
```

On a native Linux host the `docker compose exec` form is expected to work, because SQLite allows
several processes on an ordinary filesystem. **That combination has not been tested here** — the
verification in `docs/evidence/backup-restore.md` was run with the app stopped, so treat the
while-running form as unverified until it is seen working on the host you deploy to.

## Restore

```bash
docker compose down
cp data/requester.db data/requester.db.broken     # keep the evidence
gunzip -c data/backups/requester-<timestamp>.db.gz > data/requester.db
docker compose up -d
```

The restored file must remain owned by UID 1001:

```bash
sudo chown 1001:1001 data/requester.db
```

## Updating

```bash
git pull
docker compose up -d --build
```

Migrations run automatically in the entrypoint before the server starts. The admin panel shows the
running version (`APP_VERSION`, baked at build) and, once that lane lands, whether a newer release
exists. Nothing in the app updates itself.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `SQLITE_CANTOPEN` in the logs | `/data` not writable by UID 1001 | `sudo chown -R 1001:1001 data` |
| Login succeeds then bounces to `/login` | `BASE_URL` scheme does not match the public URL | Set `BASE_URL` to the exact `https://` origin |
| Login form rejects a correct password, and works at another address | That address is not in `TRUSTED_ORIGINS`; the POST returns `403 INVALID_ORIGIN`. The log line names the rejected origin | Add the origin to `TRUSTED_ORIGINS` in `.env`, restart. See `docs/ops/proxy.md` |
| `/setup` 404s unexpectedly | A user already exists, or the token row was consumed by 10 failed attempts | `docker compose restart requester` regenerates only while no user exists |
| Health check 503 | Database unreachable or migrations not applied | `docker compose exec requester node scripts/migrate.mjs` |
| Read-only file system errors | Something is writing outside `/data`, `/tmp`, `/app/.next/cache` | Those three are the only writable paths; fix the write, do not remove `read_only` |

## What the container is allowed to do

- Runs as UID 1001, read-only rootfs, all capabilities dropped, `no-new-privileges`.
- No Docker socket. No host mounts beyond `./data`.
- Outbound HTTPS to TMDB, Radarr and Sonarr once those lanes exist.