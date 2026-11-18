# Evidence — a session survives a container restart

**Spec evidence item 6.** Run 2026-11-18 against the local container.

## What was done

1. Signed in over HTTP against the running container and captured the `better-auth.session_token`
   cookie, storing it outside the browser.
2. `docker compose restart requester`, then waited for the container to report healthy.
3. Re-presented the **same** cookie to `GET /` with redirects disabled.

## Result

```
GET / with pre-restart cookie -> 200
PASS: still authenticated
```

A `200` with the shelf HTML, not a `307` to `/login`, so the session row survived the restart and the
cookie stayed valid. This is the behaviour the spec asks for: sessions live in SQLite on the volume, not
in process memory.

## What this does not prove

- It was run with `BETTER_AUTH_SECRET` set in `.env`. If the secret were ephemeral (`NODE_ENV` not
  `production`, or unset), every session would be invalid after a restart for a different reason. The
  production guard in `src/server/env.ts` is what stops that happening in a real deployment.
- The restart was `docker compose restart`, not a host reboot or an image rebuild. A rebuild keeps the
  same volume and the same secret, so the same result is expected, but it was not run.