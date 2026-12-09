# Editing files and proving a change landed

**Written against:** 2026-11-30, Next 16.4, Node 22, Windows checkout with CRLF line endings.

Two failures cost time in the same session, and both had the same shape: the change looked
applied, and nothing said otherwise.

## 1. A scripted edit can silently do nothing

An edit script that does `text.replace(old, new)` and then writes the file is a no-op when
`old` does not match — and it still exits zero. On this checkout the working tree uses CRLF,
so a pattern written with bare `\n` matches nothing, the write succeeds, and the commit
contains no change.

**Do instead:** assert the replacement happened before writing, and fail loudly when it did not.

```python
n = source.count(old)
if n != 1:
    raise SystemExit(f"expected 1 match, found {n}: {old[:60]!r}")
```

And prefer a regex that is whitespace- and line-ending-agnostic (`\s*`, `\r?\n`) over an
exact multi-line string when patching JSX, which is re-indented constantly.

**How it surfaced:** `LiveRefresh` was imported and its flag computed, but the `<LiveRefresh>`
element never reached the JSX. The page rendered, the tests passed, and the feature did not
exist. Only a browser check showed it.

## 2. A component that renders `null` cannot be verified

A client island whose job is a timer has nothing to look at, so "is it mounted?" is unanswerable
from the outside — and that is exactly the state the bug above hid in.

**Do instead:** give it a marker, the way every other behaviour in this app already does
(`data-rail`, `data-chart`, `data-request-control`).

```tsx
return <span hidden data-live-refresh={active ? "on" : "off"} data-live-refresh-ms={intervalMs} />;
```

Then a page assertion reads the arm of the code that is actually running, and a render test
covers both arms without a browser.

## 3. Prove the browser behaviour, not the intention

The timer's own evidence was a count of RSC fetches across a 50-second wait:

```js
performance.getEntriesByType('resource').filter(e => e.name.includes('_rsc')).length
```

Zero before, one after — the page re-rendered itself. A marker reading `on` with zero fetches
would have been a component that mounts and does nothing, which is a second bug wearing the
first one's clothes.

## 4. Fixtures must use the wire's field names

A storage test built its stub from the app's own `{ freeBytes, totalBytes }` type while arr sends
`{ freeSpace, totalSpace }`. The parser correctly ignored everything, the function returned null,
and the test looked like a logic bug. When a test stubs an HTTP body, copy the shape from a real
response (or from the parser's field names), never from the domain type it is parsed into.

## 5. A line-ending "repair" rewrites a whole file

Written against 2026-12-09, same checkout. The tree is mixed: files written by tooling are LF, older
files were committed with CRLF, and `core.autocrlf=true` means Git normalizes what it stores.
Restoring CRLF on a file before pushing it back — the obvious "be faithful" move — turned a
65-line change into a 573-line diff, because the stored blob was LF and every line then differed.

**Do instead:** write back what the tree already has (LF here), let Git normalize on commit, and
read `git diff --stat` before staging. A change that touches every line of a file it did not mean
to rewrite is a line-ending accident, not a refactor. The advice above still holds for *matching*
text (use the patch tool or `\r?\n`); it is not a licence to rewrite endings on the way back.
