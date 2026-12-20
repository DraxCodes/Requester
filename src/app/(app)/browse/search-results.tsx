import Link from "next/link";
import { chipClass } from "@/components/browse/chip";
import { PosterWall } from "@/components/poster/poster-wall";
import { RetryButton } from "@/components/ui/retry-button";
import {
  BROWSE_FILTERS,
  FILTER_LABEL,
  type BrowseFilter,
} from "@/lib/browse-filter";
import { availabilityKey, type ArrPresenceMap, type AvailabilityMap } from "@/lib/library";
import { INTEGRATIONS_HINT } from "@/lib/request-copy";
import type { SearchResult, ShelfTitle } from "@/server/metadata";

export type SearchSort = "relevance" | "newest" | "oldest";

const SEARCH_SORTS: readonly SearchSort[] = ["relevance", "newest", "oldest"];
const SEARCH_SORT_LABEL: Record<SearchSort, string> = {
  relevance: "Relevance",
  newest: "Newest",
  oldest: "Oldest",
};

export function parseSearchSort(raw: string | undefined | null): SearchSort {
  return raw === "newest" || raw === "oldest" ? raw : "relevance";
}

export function parseHidePlex(raw: string | undefined | null): boolean {
  return raw === "1" || raw === "true";
}

function applySearchFilters({
  titles,
  filter,
  sort,
  hidePlex,
  availability,
}: {
  titles: readonly ShelfTitle[];
  filter: BrowseFilter;
  sort: SearchSort;
  hidePlex: boolean;
  availability?: AvailabilityMap;
}): ShelfTitle[] {
  const filtered = titles.filter((title) => {
    if (filter === "films" && title.mediaType !== "movie") return false;
    if (filter === "series" && title.mediaType !== "tv") return false;
    if (hidePlex) {
      const sources = availability?.get(availabilityKey(title.mediaType, title.tmdbId)) ?? [];
      if (sources.includes("plex")) return false;
    }
    return true;
  });

  if (sort === "relevance") return filtered;
  return [...filtered].sort((a, b) => {
    if (a.year === null && b.year === null) return 0;
    if (a.year === null) return 1;
    if (b.year === null) return -1;
    return sort === "newest" ? b.year - a.year : a.year - b.year;
  });
}

/**
 * One page of catalogue search, or the reason there isn't one.
 *
 * Extracted from `page.tsx` because the spec named this file (§5) and because
 * the page there was carrying a 96-line component behind a five-way branch. The
 * heading lives in the page, not here: in a search state it *is* the page's h1,
 * and a section cannot own the document's top-level heading.
 *
 * Four states, one per branch: unconfigured, error, no matches, results. Each
 * carries exactly one primary action, and each sets its own `hover` because
 * these are anchors styled as the primary button, not the `Button` component.
 */
export function SearchResults({
  search,
  isAdmin,
  availability,
  arrPresence,
  filter = "all",
  sort = "relevance",
  hidePlex = false,
}: {
  search: SearchResult;
  isAdmin: boolean;
  availability?: AvailabilityMap;
  arrPresence?: ArrPresenceMap;
  filter?: BrowseFilter;
  sort?: SearchSort;
  hidePlex?: boolean;
}) {
  const { query, titles, page, totalPages, state } = search;
  const visible = applySearchFilters({ titles, filter, sort, hidePlex, availability });
  const hasActiveFilter = filter !== "all" || hidePlex;
  const hrefFor = (overrides: {
    page?: number;
    filter?: BrowseFilter;
    sort?: SearchSort;
    hidePlex?: boolean;
  }) =>
    searchHref(query, {
      page: overrides.page ?? 1,
      filter: overrides.filter ?? filter,
      sort: overrides.sort ?? sort,
      hidePlex: overrides.hidePlex ?? hidePlex,
    });

  return (
    <section aria-labelledby="results-heading" className="mt-8 sm:mt-10">
      {state === "unconfigured" ? (
        <div className="mt-4 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">TMDB isn’t connected.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {isAdmin
              ? INTEGRATIONS_HINT
              : "Ask your admin to connect TMDB in Integrations."}
          </p>
          {isAdmin ? (
            <Link
              href="/settings/integrations"
              className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
            >
              Open integrations
            </Link>
          ) : (
            <Link
              href="/browse"
              className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
            >
              Back to browse
            </Link>
          )}
        </div>
      ) : state === "error" ? (
        <div className="mt-4 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">Search didn’t answer.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            TMDB may be having a moment. Try again, or browse the lists instead.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <RetryButton />
            <Link
              href="/browse"
              className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
            >
              Browse the lists
            </Link>
          </div>
        </div>
      ) : titles.length === 0 && page > 1 ? (
        <div className="mt-4 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">No results on page {page}.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            There aren’t this many pages for “{query}”.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href={hrefFor({ page: 1 })}
              className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
            >
              Back to page 1
            </Link>
            {page - 1 > 1 ? (
              <Link
                href={hrefFor({ page: Math.min(page - 1, totalPages) })}
                className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
              >
                <span aria-hidden="true">←</span>&nbsp;Previous
              </Link>
            ) : null}
          </div>
        </div>
      ) : titles.length === 0 ? (
        <div className="mt-4 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">Nothing matches “{query}”.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Try a shorter search, or check the spelling.
          </p>
          <Link
            href="/browse"
            className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
          >
            Clear the search
          </Link>
        </div>
      ) : (
        <>
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <nav aria-label="Filter search results by type">
                <ul role="list" className="flex flex-wrap items-center gap-2">
                  {BROWSE_FILTERS.map((value) => {
                    const active = value === filter;
                    return (
                      <li key={value}>
                        <Link
                          href={hrefFor({ page, filter: value })}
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
              <span aria-hidden="true" className="hidden h-5 w-px bg-border sm:block" />
              <Link
                href={hrefFor({ page, hidePlex: !hidePlex })}
                aria-current={hidePlex ? "true" : undefined}
                className={chipClass(hidePlex)}
              >
                Hide on Plex
              </Link>
            </div>

            <nav aria-label="Sort search results">
              <ul role="list" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {SEARCH_SORTS.map((value) => {
                  const active = value === sort;
                  return (
                    <li key={value}>
                      <Link
                        href={hrefFor({ page, sort: value })}
                        aria-current={active ? "true" : undefined}
                        className={
                          active
                            ? "font-medium text-foreground underline decoration-accent decoration-2 underline-offset-4"
                            : "text-muted underline-offset-4 hover:text-foreground hover:underline"
                        }
                      >
                        {SEARCH_SORT_LABEL[value]}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>

          {hasActiveFilter && visible.length > 0 && visible.length < titles.length ? (
            <p className="mb-4 text-xs text-muted">
              Showing {visible.length} of {titles.length} on this page
            </p>
          ) : null}

          {visible.length === 0 ? (
            <div className="mt-2 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
              <p className="text-sm text-foreground">No matches on this page with the current filters.</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                {totalPages > 1
                  ? "Clear the filters or check another page of results."
                  : "Clear the filters to see everything returned for this search."}
              </p>
              <Link
                href={searchHref(query, { page, filter: "all", sort: "relevance", hidePlex: false })}
                className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
              >
                Clear filters
              </Link>
            </div>
          ) : (
            <div className="mt-2">
              <PosterWall titles={visible} availability={availability} arrPresence={arrPresence} />
            </div>
          )}

          {totalPages > 1 ? (
            <nav aria-label="Search pages" className="mt-8 flex items-center justify-between gap-4">
              {page > 1 ? (
                <Link
                  href={hrefFor({ page: page - 1 })}
                  className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
                >
                  <span aria-hidden="true">←</span>&nbsp;Previous
                </Link>
              ) : (
                <span />
              )}
              {page < totalPages ? (
                <Link
                  href={hrefFor({ page: page + 1 })}
                  className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
                >
                  Next&nbsp;<span aria-hidden="true">→</span>
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </>
      )}
    </section>
  );
}

/** `page=1`, `type=all`, `sort=relevance`, and `hidePlex=false` are defaults and omitted from URLs. */
function searchHref(
  query: string,
  {
    page = 1,
    filter = "all",
    sort = "relevance",
    hidePlex = false,
  }: {
    page?: number;
    filter?: BrowseFilter;
    sort?: SearchSort;
    hidePlex?: boolean;
  } = {},
): string {
  const params = new URLSearchParams();
  params.set("q", query);
  if (filter !== "all") params.set("type", filter);
  if (sort !== "relevance") params.set("sort", sort);
  if (hidePlex) params.set("hidePlex", "1");
  if (page > 1) params.set("page", String(page));
  return `/browse?${params.toString()}`;
}