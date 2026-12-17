import Link from "next/link";
import type { ArrPresenceMap, AvailabilityMap } from "@/lib/library";
import { PosterWall } from "@/components/poster/poster-wall";
import { RetryButton } from "@/components/ui/retry-button";
import { INTEGRATIONS_HINT } from "@/lib/request-copy";
import type { SearchResult } from "@/server/metadata";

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
}: {
  search: SearchResult;
  isAdmin: boolean;
  availability?: AvailabilityMap;
  arrPresence?: ArrPresenceMap;
}) {
  const { query, titles, page, totalPages, state } = search;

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
              href={searchHref(query, 1)}
              className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
            >
              Back to page 1
            </Link>
            {page - 1 > 1 ? (
              <Link
                href={searchHref(query, Math.min(page - 1, totalPages))}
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
          <div className="mt-2">
            <PosterWall titles={titles} availability={availability} arrPresence={arrPresence} />
          </div>

          {totalPages > 1 ? (
            <nav aria-label="Search pages" className="mt-8 flex items-center justify-between gap-4">
              {page > 1 ? (
                <Link
                  href={searchHref(query, page - 1)}
                  className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
                >
                  <span aria-hidden="true">←</span>&nbsp;Previous
                </Link>
              ) : (
                <span />
              )}
              {page < totalPages ? (
                <Link
                  href={searchHref(query, page + 1)}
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

/** `page=1` is the absence of a page, so it never appears in a URL. */
function searchHref(query: string, page: number): string {
  const encoded = encodeURIComponent(query);
  return page > 1 ? `/browse?q=${encoded}&page=${page}` : `/browse?q=${encoded}`;
}