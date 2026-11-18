# Evidence — backup and restore

**Spec evidence item 20.** Run 2026-11-18. This one produced a finding, so it is written up in full.

## What was attempted first

The runbook's documented command, with the app running:

```bash
docker compose exec -T requester node scripts/backup.mjs
```

It failed:

```
SqliteError: unable to open database file
  code: 'SQLITE_CANTOPEN'
    at Database.exec (/app/node_modules/better-sqlite3/lib/wrappers.js:9:14)
```

## Why, established rather than guessed

The failure looked like a permissions problem, so it was narrowed down:

| Probe | Result |
| --- | --- |
| `writeFileSync` into `/data/backups` as UID 1001 | OK — writes fine |
| `openSync(db, "r" / "r+" / "a")` as UID 1001 | OK — the OS allows it |
| SQLite opens a non-database file in `/data` | `SQLITE_NOTADB` — so open succeeds |
| SQLite creates and reopens a fresh DB in `/data` | OK |
| SQLite opens a **byte copy** of the live file, same directory | OK |
| SQLite opens the **live file** while the app runs | `SQLITE_CANTOPEN` |
| Same, with the app stopped | **OK** |

So the filesystem is writable, the file is readable, and the only variable is that the app process has
the database open. `VACUUM INTO` was also tried against `/tmp` and with `temp_store = MEMORY`; both still
failed, so this is not a temp-directory problem.

Conclusion: on Docker Desktop the bind mount will not let a second process open the SQLite file the app
holds, and SQLite reports it as `CANTOPEN` rather than `BUSY`, which is why the error reads like a
permissions fault.

## The dump, taken with the app stopped

```bash
docker compose stop requester
docker compose run --rm --no-deps --entrypoint node requester scripts/backup.mjs
docker compose start requester
```

```
[requester] backup written: /data/backups/requester-2026-11-18T01-10-09-872Z.db.gz (2 KB)
```

A real gzip archive, 2229 bytes.

## The restore, executed exactly as documented

1. Inserted a marker row (`app_setting.restore_probe = 'present'`), then ran the dump.
2. Deleted the marker. Confirmed absent: `marker: (absent) | users: 1`.
3. Stopped the app, gunzipped the dump over `data/requester.db`, started the app.
4. Read the marker back: **`marker: present | users: 1`**.

The user row survived with it, and the container came back healthy with `GET /api/health` returning
`{"ok":true,"version":"0.1.0-local"}` on the restored file.

The runbook's restore line uses `gunzip`, which the Windows dev shell does not have; the restore here
used `node:zlib` with identical effect. On the Linux host the documented `gunzip -c ... >` line is the
one to use.

## Consequences recorded

- `scripts/backup.mjs` now detects `SQLITE_CANTOPEN` and prints the stop/run/start recipe instead of a
  bare SQLite error.
- `docs/ops/runbook.md` documents the Docker Desktop constraint and marks the while-running form
  **unverified** on this machine.
- **Not run:** the nightly cron entry, and the while-running form on a native Linux host.