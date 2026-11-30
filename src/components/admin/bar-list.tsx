import Link from "next/link";

/**
 * A text-first bar list.
 *
 * The bar is decoration: every value is already a sentence in the row, so a
 * screen reader, a 375px screen and a monochrome print all get the same fact.
 * It is server-rendered and has no client state.
 */

export type BarRow = {
  key: string;
  label: string;
  /** The sentence beside the bar, e.g. `2 films · 3 series` or `4 plays · Film`. */
  detail: string;
  value: number;
  /** When set, the label is the one link in the row. */
  href?: string;
};

export function BarList({ rows, label }: { rows: BarRow[]; label: string }) {
  const max = Math.max(1, ...rows.map((row) => row.value));

  return (
    <ul aria-label={label} className="mt-4 space-y-3">
      {rows.map((row) => {
        const name = (
          <span className="min-w-0 text-sm leading-snug text-foreground">{row.label}</span>
        );
        return (
          <li key={row.key} data-bar-label={row.label} data-bar-value={row.value}>
            <div className="flex items-baseline justify-between gap-3">
              {row.href ? (
                <Link
                  href={row.href}
                  title={row.label}
                  className="min-w-0 text-sm leading-snug text-foreground underline-offset-4 hover:underline"
                >
                  {row.label}
                </Link>
              ) : (
                name
              )}
              <span className="shrink-0 text-xs tabular-nums text-muted">{row.detail}</span>
            </div>
            <div
              aria-hidden="true"
              className="mt-1 h-1.5 overflow-hidden rounded-full bg-border/60"
            >
              <span
                className="block h-full rounded-full bg-accent/70"
                style={{
                  width: `${row.value <= 0 ? 0 : Math.max(4, Math.round((row.value / max) * 100))}%`,
                }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}