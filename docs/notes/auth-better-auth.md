# Better Auth in this repo

Written against `better-auth 1.7.25`, `@node-rs/argon2 2.2.2`.

`src/server/auth/index.ts` is the whole configuration; the operational side (setup token,
first-run flow) is in `docs/ops/runbook.md`.

## The instance is built lazily and memoised

For the same reason as `loadEnv()`: `next build` collects page data with no secrets in the
environment, and a module-level `betterAuth(...)` that reads `ENCRYPTION_KEY` would make the
build check fail for the wrong reason. Call `getAuth()`; never construct a second instance.

## No public signup, and the guard is not the only fence

```ts
emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 10 }
```

- `/setup` writes the first admin directly and deletes the `bootstrap` row.
- Later accounts are created by an admin through the admin plugin.
- `tests/guard.test.ts` enforces the *routing* half: every protected page lives under
  `src/app/(app)/`, `src/app/page.tsx` must not exist, and the only permitted top-level
  route directories are `(app)`, `(auth)`, `setup`, `api`. Adding a new top-level route
  directory fails the suite by design — put API handlers under `api/`.

## Cookies are derived from `BASE_URL`, not from `X-Forwarded-Proto`

`useSecureCookies: env.baseUrl.startsWith("https://")`. Behind nginx, Caddy or NPM the
forwarded header is attacker-influenced in ways an operator cannot see; stating the public
origin once is the deterministic choice. Consequence: **`BASE_URL` must be the public
origin**, or every cookie is issued for the wrong scheme/host and login silently fails on
one of the hops. `docs/ops/proxy.md` covers the operator side.

## `cookieCache` is disabled on purpose

With it enabled, session validity is cached in the cookie, so a revoked session keeps
working until the cache expires. Disabled, every request validates against the database —
acceptable at family scale, and it makes "disable this account" take effect immediately.
Do not enable it to save a query.

## `nextCookies()` must stay last in the plugin array

It finalises cookies set inside server actions. Any plugin after it loses that behaviour.

## Passwords are argon2, wrapped rather than duplicated

`hashPassword` / `verifyPassword` in `src/server/auth/passwords.ts` are passed to Better
Auth through the `password: { hash, verify }` hook. There is one hashing path: do not add a
second.

Where those functions are covered, so nobody goes looking in the wrong file:

- `tests/auth.test.ts` — creates a user with `createUserByAdmin`, then signs in through
  `getAuth().api.signInEmail`; both directions of the hash hook are exercised there.
- `tests/bootstrap.test.ts:65` — asserts the stored value starts with `$argon2id$`.
- `tests/crypto.test.ts` covers `src/server/crypto.ts` (`sha256`, `safeEqual`,
  `encryptSecret`, `decryptSecret`, `maskSecret`) and holds **no password tests**.

## Dev auto sign-in has three gates — all three, or none

`src/server/auth/dev-login.ts` requires `NODE_ENV=development`, `DEV_AUTO_LOGIN=1`, and a
`DATABASE_PATH` that is not the production file. The third gate exists because the
development default is `./data/requester.db`, which is exactly the file compose mounts as
the production database (`docs/notes/sqlite-drizzle.md`). Without it, a dev boot could mint
a public admin password into the real database.

That reasoning was a finding from the security lens, and it is the reason the brief for an
auth change asks "treat this as an authentication bypass and decide whether it is
contained" rather than "is sign-up disabled".