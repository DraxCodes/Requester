# Notes for the next agent

A working notebook, not a manual. Each file records something that cost a session time
and would cost the next one the same — a library behaving unlike its documentation, a
version-specific detail, an environment trap, or the reliable way to run a procedure the
project does often.

The writing rule is in `AGENTS.md` under "Docs for the next agent". Read this directory
before debugging. Do not duplicate the spec (`.scratch/requester/spec.md`), the ADRs
(`docs/adr/`), the ops guides (`docs/ops/`) or the glossary — link to them instead.

| Note | Covers |
| --- | --- |
| [next-16.md](next-16.md) | Standalone output, `serverExternalPackages`, `agentRules: false`, dev origins, `.next/dev/` vs `.next/` |
| [tailwind-4.md](tailwind-4.md) | CSS-first config, `@theme inline`, the `data-theme` variant, why there is no `tailwind.config.js` |
| [sqlite-drizzle.md](sqlite-drizzle.md) | One connection per process, the four pragmas, migrations, `DATABASE_PATH` defaults |
| [auth-better-auth.md](auth-better-auth.md) | Lazy construction, `disableSignUp`, cookies from `BASE_URL`, what the guards assume |
| [capture-harness.md](capture-harness.md) | `npm run capture` end to end, what it asserts, why it builds first |
| [plex-api.md](plex-api.md) | `Guid[].id` vs `guid`, `includeGuids=1`, body-counted pagination, `leafCount`, `type=4` episodes |
| [windows-powershell.md](windows-powershell.md) | The UTF-8 BOM, `Get-Content` decoding, the false `$LASTEXITCODE`, `git push` on stderr |
| [docker-dev.md](docker-dev.md) | The `dev` profile, why Turbopack cannot see bind-mount edits, Compose Watch and the volumes |
| [surplus-seats.md](surplus-seats.md) | The catalogue endpoint, price units, listed-vs-routable, seat routing limits |

Add a note the moment the lesson is understood, in the same commit as the fix. Update the
note rather than appending a second one, and delete what stopped being true.