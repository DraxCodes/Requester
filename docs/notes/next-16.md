# Next 16 in this repo

Written against `next 16.4.6`, `react 19.3.1`, `typescript 7.0.2` (`package.json`).

## Standalone output is the artifact that ships

`next.config.ts:4` sets `output: "standalone"`. The build writes `.next/standalone/`,
whose `server.js` is the container entry point. `scripts/capture.mjs` runs that file
rather than `next start`, because `next start` warns against a standalone build and the
point of the capture is to exercise what actually ships.

Consequence: anything only present because `next start` reads the project tree — a file
read at runtime by relative path, an unlisted asset — is missing in the container. If a
feature reads from disk, confirm it survives `node .next/standalone/server.js`.

## `serverExternalPackages` keeps native modules out of the bundle

```ts
serverExternalPackages: ["better-sqlite3", "@node-rs/argon2", "drizzle-orm"]
```

`better-sqlite3` and `@node-rs/argon2` load `.node` binaries; bundling them produces a
build that compiles and then fails at import. A new native dependency needs adding here in
the same change that adds it.

## `agentRules: false` is deliberate

Next 16 writes a managed block into `AGENTS.md` on every dev boot. In this repo `AGENTS.md`
carries the vendored workflow base's managed block, so that append is drift:
`node .opencode/tools/base.mjs check .` reports it and the next `update` refuses. Leave the
flag off. If an agent-authored block reappears, `next.config.ts:11` is where it came from.

## Dev origins must be bare hostnames

Next blocks its dev resources — including hot reload — when the browser's origin is not one
it recognises, which is exactly what happens when the dev server is opened by a LAN name,
a Tailscale name or an IP instead of `localhost`. `allowedDevOrigins` is fed from
`DEV_ALLOWED_ORIGINS` (comma-separated) so the config stays machine-independent.

Two details that cost time:

- Next wants **bare hostnames**. The config normalises a pasted URL: scheme, path and port
  are stripped. An IPv6 literal keeps its brackets, because there the colon is the address.
- Lowercasing happens in the config; a mixed-case value in `.env` is fine.

The operator-facing version of this is `docs/ops/live-dev.md`.

## `.next/dev/` keeps dev output out of the build's way

`next dev` and `next build` no longer share the files that matter. On `next 16.4.6` with Turbopack, dev
writes its manifests and server chunks under `.next/dev/`, and the build writes the rest of `.next/`, so a
build does not corrupt a running dev server. Measured: a full `npm run build` and `npm run capture` with
the dev server up, then an edit to a heading was still picked up without a restart.

Earlier notes warned the two would fight, and that was true of the Turbopack builds that shared one
directory. The warning is now the wrong rule to follow: stopping the dev server before every build is
what made the live view useless during a task. `docs/ops/live-dev.md` says how the two run together.

## `loadEnv()` is never called at module scope

`next build` collects page data in an environment with no secrets. A module-level
`loadEnv()` throw makes the seam's build check red for a reason unrelated to the code, so
`src/server/env.ts`, `src/server/auth/index.ts` and `src/server/db/index.ts` all construct
lazily and memoise. Keep that shape when adding a module that needs a secret.