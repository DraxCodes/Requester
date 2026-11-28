# Tailwind 4 in this repo

Written against `tailwindcss 4.3.5`, `@tailwindcss/postcss 4.3.5`, `postcss 8.5.33`.
The token *decision* is `docs/adr/0002-design-tokens.md`; this note is the mechanics of
making it work.

## There is no `tailwind.config.js`

Tailwind 4 is CSS-first. The only configuration is `src/app/globals.css`:

- `@import "tailwindcss";` replaces the three `@tailwind base/components/utilities` lines
  from v3. `postcss.config.mjs` has exactly one plugin: `@tailwindcss/postcss`.
- `@theme inline { --color-surface: var(--surface); }` maps a CSS variable to a utility.
  Until a token appears there, `bg-surface` does not exist — and the class fails silently
  in the sense that no style is emitted.
- `@custom-variant` defines a variant. This repo needs it because it themes by attribute,
  not by `prefers-color-scheme`:

```css
@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));
```

## Theme is an attribute on `<html>`, and dark is the default

`src/app/layout.tsx` renders `<html lang="en-GB" data-theme="dark" suppressHydrationWarning>`.
`globals.css` declares the dark token block for `:root` and for `[data-theme="dark"]`, and a
light block for `[data-theme="light"]`, with `color-scheme` matching so native controls and
scrollbars follow.

Consequences worth knowing before touching the theme:

- A component never hard-codes a colour. Every value is `var(--token)` in the CSS block and
  a utility (`bg-surface`, `text-muted`, `border-border`) in markup. A new colour means a
  token in both blocks, then a `@theme inline` entry.
- The attribute is set server-side, so there is no flash of the wrong theme and no
  `classList` toggle to wait for. `scripts/capture.mjs` flips it with
  `document.documentElement.dataset.theme = theme`, which is how both themes get captured
  from one process.
- `suppressHydrationWarning` on `<html>` is there because an attribute set on the element
  can differ from the server render in a browser extension; do not remove it without
  checking that the warning is genuinely gone.
- There is currently **no user-facing theme switch**. Adding one means persisting a choice
  (cookie or `app_setting`) and setting `data-theme` before paint; do not bolt a
  `useState` toggle onto a client component and accept the flash.

## Utility conventions in the components

`src/components/ui/` holds the vendored primitives (`button`, `card`, `input`, `label`) with
`class-variance-authority` for variants and `tailwind-merge` for overrides. Two rules that
keep the dark/light pair honest:

- Compose conditional classes through `clsx`, never string interpolation — a stray space
  or a `false` in the class list is invisible until the utility silently disappears.
- Never add a `dark:` variant to reach the light theme. `dark:` matches the dark attribute
  and the light block is the fallback; writing both doubles the maintenance for no gain.

## Sizing

The poster card (`src/components/poster/poster-card.tsx`) is the sizing convention this repo
does have — copy it rather than inventing a second one:

- The image box is `aspect-[2/3] w-full shrink-0` on a wrapper, with the blur placeholder
  `absolute inset-0` and the real poster filling it, so the grid is complete before any bytes
  arrive (`npm run capture` measures CLS 0.000 while the wall loads).
- The caption is part of the height budget, not decoration under it. The title is a fixed
  two-line block — `line-clamp-2 min-h-[2lh]` — and `year · type · genre` is pushed to the
  cell's bottom edge with `mt-auto`. The meta line is `line-clamp-1` so a long genre name
  cannot wrap and change the reservation. Tailwind 4 emits `min-height:2lh` verbatim, and `lh`
  resolves against the element's own line-height, so a change to `text-sm` or `leading-snug`
  moves the reservation with it. Do not freeze it as a px value.
- The `<li>` is `flex min-w-0 flex-col`. A grid item already stretches to its row's height, and
  that stretch is what puts every caption in a row on one baseline — the harness asserts the
  spread is 0px across 8 rows at 375 and 4 rows at 900. `min-h-[2lh]` is what keeps rows with
  no two-line title the same height as rows that have one.