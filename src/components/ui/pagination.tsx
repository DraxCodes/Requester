import Link from "next/link";

/**
 * One pagination control for every admin list.
 *
 * The URL owns the page, so these are links, not client state: a copied address
 * opens the same slice, and the back button works. A single page still shows the
 * count, because "how many are there" is the question the control answers first.
 */

export function Pagination({
  label,
  singularLabel,
  page,
  pageCount,
  from,
  to,
  total,
  hrefFor,
}: {
  /** Plural noun for the sentence: `accounts`. */
  label: string;
  /** Optional singular noun when `total === 1`; defaults to stripping a trailing `s`. */
  singularLabel?: string;
  page: number;
  pageCount: number;
  from: number;
  to: number;
  total: number;
  hrefFor: (page: number) => string;
}) {
  const previous = page > 1;
  const next = page < pageCount;
  const noun =
    total === 1
      ? singularLabel ?? (label.endsWith("s") ? label.slice(0, -1) : label)
      : label;

  const linkClass =
    "inline-flex h-8 items-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-3 text-sm text-foreground transition-colors hover:bg-elevated";
  const offClass =
    "inline-flex h-8 items-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-3 text-sm text-muted opacity-50";

  return (
    <nav
      aria-label={`${label} pages`}
      data-page-summary
      className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4"
    >
      <p className="text-sm text-muted">
        Showing <span className="text-foreground tabular-nums">{from}–{to}</span> of{" "}
        <span className="text-foreground tabular-nums">{total}</span> {noun}
      </p>

      {pageCount > 1 ? (
        <div className="flex items-center gap-2 sm:gap-3">
          {previous ? (
            <Link href={hrefFor(page - 1)} rel="prev" className={linkClass}>
              Previous
            </Link>
          ) : (
            <span aria-disabled="true" className={offClass}>
              Previous
            </span>
          )}
          <span className="text-sm text-muted tabular-nums" data-page-current>
            Page {page} of {pageCount}
          </span>
          {next ? (
            <Link href={hrefFor(page + 1)} rel="next" className={linkClass}>
              Next
            </Link>
          ) : (
            <span aria-disabled="true" className={offClass}>
              Next
            </span>
          )}
        </div>
      ) : null}
    </nav>
  );
}