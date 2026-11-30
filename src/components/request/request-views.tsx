import Link from "next/link";
import { chipClass } from "@/components/browse/chip";
import {
  REQUEST_SORTS,
  REQUEST_VIEWS,
  SORT_LABEL,
  VIEW_LABEL,
  requestsHref,
  type RequestSort,
  type RequestView,
} from "@/lib/request-filter";

/**
 * The list's three questions, as links.
 *
 * URL state rather than an island, for the same reasons the browse filter is:
 * shareable, works with JavaScript off, and Back steps through the cuts. The
 * counts are the page's own numbers, computed from the same rows it renders, so
 * a cut can never claim more than the list can show.
 */
export function RequestViews({
  view,
  sort,
  counts,
}: {
  view: RequestView;
  sort: RequestSort;
  counts: Record<RequestView, number>;
}) {
  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
      <nav aria-label="Filter requests">
        <ul role="list" className="flex flex-wrap items-center gap-2">
          {REQUEST_VIEWS.map((value) => {
            const active = value === view;
            const count = counts[value];
            return (
              <li key={value}>
                <Link
                  href={requestsHref({ view: value, sort })}
                  aria-current={active ? "true" : undefined}
                  className={chipClass(active)}
                >
                  {VIEW_LABEL[value]}
                  <span className="ml-1.5 tabular-nums opacity-70">{count}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <nav aria-label="Order requests">
        <ul role="list" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {REQUEST_SORTS.map((value) => (
            <li key={value}>
              <Link
                href={requestsHref({ view, sort: value })}
                aria-current={value === sort ? "true" : undefined}
                className={
                  value === sort
                    ? "font-medium text-foreground underline decoration-accent decoration-2 underline-offset-4"
                    : "text-muted underline-offset-4 hover:text-foreground hover:underline"
                }
              >
                {SORT_LABEL[value]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}