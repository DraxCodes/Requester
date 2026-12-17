import Link from "next/link";
import {
  BROWSE_FILTERS,
  FILTER_LABEL,
  filterHref,
  type BrowseFilter,
} from "@/lib/browse-filter";
import type { GenreSort } from "@/lib/genres";
import { cn } from "@/lib/utils";
import { chipClass } from "./chip";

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
  genre,
  sort,
  season,
  className,
}: {
  /** The page's own path, so the same component links `/` and `/browse` correctly. */
  path: string;
  filter: BrowseFilter;
  /** Home narrows its rails with `q`; the switch has to keep the search. */
  q?: string;
  /** A genre page keeps its genre when the kind changes. */
  genre?: string | null;
  /** And its ordering. */
  sort?: GenreSort;
  /** A seasonal page keeps its season when the kind changes. */
  season?: string | null;
  className?: string;
}) {
  return (
    <nav aria-label="Filter by type" className={cn("mt-6 sm:mt-8", className)}>
      <ul role="list" className="flex flex-wrap items-center gap-2">
        {BROWSE_FILTERS.map((value) => {
          const active = value === filter;
          return (
            <li key={value}>
              <Link
                href={filterHref({ path, filter: value, q, genre, sort, season })}
                aria-current={active ? "true" : undefined}
                className={chipClass(active)}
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