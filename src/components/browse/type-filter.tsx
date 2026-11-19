import Link from "next/link";
import {
  BROWSE_FILTERS,
  FILTER_LABEL,
  filterHref,
  type BrowseFilter,
} from "@/lib/browse-filter";
import { cn } from "@/lib/utils";

/**
 * The kind filter: three links, one of them current.
 *
 * Links, not radio buttons or a client toggle, because the filter is URL state
 * — the same seam as `?q=` and `?page=`. That buys shareability, a Back button
 * that steps back through the filters, and a control that works with JavaScript
 * unavailable, for no code and no island.
 *
 * `aria-current="true"` rather than `"page"`: it is the same page in a different
 * cut, not a different document.
 */
export function TypeFilter({
  path,
  filter,
  q,
}: {
  /** The page's own path, so the same component links `/` and `/browse` correctly. */
  path: string;
  filter: BrowseFilter;
  /** Home narrows its rails with `q`; the switch has to keep the search. */
  q?: string;
}) {
  return (
    <nav aria-label="Filter by type" className="mt-6 sm:mt-8">
      <ul role="list" className="flex flex-wrap items-center gap-2">
        {BROWSE_FILTERS.map((value) => {
          const active = value === filter;
          return (
            <li key={value}>
              <Link
                href={filterHref({ path, filter: value, q })}
                aria-current={active ? "true" : undefined}
                className={cn(
                  "inline-flex h-8 items-center rounded-full border px-3.5 text-sm transition-colors",
                  active
                    ? "border-transparent bg-accent font-medium text-accent-foreground hover:opacity-90"
                    : "border-border text-muted hover:border-muted hover:text-foreground",
                )}
              >
                {FILTER_LABEL[value]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}