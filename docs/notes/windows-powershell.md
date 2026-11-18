# PowerShell and this repo

The development machine is Windows. These four traps each cost real time here; none of
them is a code defect.

## `Set-Content -Encoding utf8` writes a BOM

On Windows PowerShell 5.1, `Set-Content -Encoding utf8` emits a UTF-8 **BOM**, and the
bytes before the first line break whatever reads the file next. A source file rewritten
that way once corrupted `src/app/(app)/page.tsx` mid-test, and the build error pointed at
the first character, not at the encoding.

Use either:

```powershell
[System.IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))
```

or the editor tool. For a commit message, the `[System.IO.File]::WriteAllText` form plus
`git commit -F <path>` is reliable.

## `Get-Content` without `-Encoding` misreads em dashes

The default decoder on this machine is ANSI, so `Get-Content file.md` renders `—` as `?`
or `-`. **The file is fine.** Verify with `Get-Content -Encoding utf8`, or better:

```powershell
node -e "const s=require('fs').readFileSync('AGENTS.md','utf8'); console.log((s.match(/\uFFFD/g)||[]).length)"
```

A count of `0` replacement characters is the actual test. Do not "fix" a file whose only
symptom is a mangled preview.

## `$LASTEXITCODE` goes false when a pipe closes early

`something 2>&1 | Select-Object -First 5` kills the producer after five lines. For a native
command that means it is still running when the pipe closes, and `$LASTEXITCODE` can come
back as `1` on a run that succeeded.

When the exit code matters, run the command without truncating output and capture the code
immediately:

```powershell
node .opencode/tools/base.mjs check . 2>&1 | Out-Null; Write-Output "check exit=$LASTEXITCODE"
```

This applies to `base check`, `base doctor`, `base status`, `npm test` and `npm run build`.
`status` exits 0 normally, so a `1` there is usually the pipe, not drift.

## `git push` prints progress on stderr, and PowerShell calls that an error

`git push` writes `To https://github.com/...` and the ref update to stderr. PowerShell
surfaces that as `NativeCommandError` with a red block, while `$LASTEXITCODE` is `0` and
the push succeeded. Read the exit code, not the colour. The same applies to `git tag -a`
and `git commit -F`.

## Quoting in one-liners

The shell scanner rejects a command whose quotes do not balance, which happens easily with
nested `node -e "..."` containing single quotes. Keep one-liners to one level of quoting, or
write the script to a temp file first.

## Also worth knowing

- The live dev server runs as a background process; `taskkill /PID <pid> /T /F` stops it. It does
  not need stopping before a build any more: dev output lives in `.next/dev/` since `next 16.4.6`
  (`docs/notes/next-16.md`).
- `%TEMP%` is `C:\Users\joelp\AppData\Local\Temp` and is the approved scratch directory for
  handoffs, commit messages and probe scripts.