import Link from "next/link";
import { PosterRow } from "@/components/poster/poster-row";
import { PosterWall } from "@/components/poster/poster-wall";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getSessionUser } from "@/server/auth/session";
import { getBrowseRows, searchTitles } from "@/server/metadata";

export const dynamic = "force-dynamic";
export const metadata = { title: "Browse — Requester" };

/**
 * Browse: the shelf's three lists, or a page of catalogue search results.
 *
 * The URL is the state (lane 1 spec, D1-A): `?q=` and `?page=` are the only
 * query state, and the server renders whatever they say. There is no client
 * component and no `/api/browse` route, so a first paint, a deep link and a
 * back-button restore all cross the same seam — and the form is a real GET
 * form, which is why it works with JavaScript unavailable.
 */
export default async function BrowsePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string; refresh?: string }>;
}) {
  const { q, page: rawPage, refresh } = await searchParams;
  const query = (q ?? "").trim();
  const requesting = query.length > 0;
  const page = Number.parseInt(rawPage ?? "1", 10) || 1;

  const search = requesting ? await searchTitles({ query, page }) : null;
  const rows = search ? [] : await getBrowseRows({ force: refresh === "1" });

  const current = await getSessionUser();
  const isAdmin = current?.role === "admin";

  // Every row sharing one cause is one sentence, not three: the empty shelf
  // already states this in the same voice, and three identical notices would
  // read as three failures.
  const unconfigured = rows.length > 0 && rows.every((row) => row.state === "unconfigured");
  const retryable = rows.some((row) => row.state === "error" || row.state === "stale");

  // A search is a different state, not a section of this one, so it owns the
  // page's heading. Leaving "Find something to watch" and the rows' subtitle on
  // screen while the rows are gone told the user the page had not changed - the
  // gate named that as the first flaw holding the lane at 7.
  const resultPageLine =
    search && search.state === "fresh" && search.totalPages > 1
      ? `Page ${search.page} of ${search.totalPages}`
      : null;

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-12 sm:px-6 sm:pt-16">
      <div className="max-w-2xl">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h1
            id={search ? "results-heading" : undefined}
            className="text-balance text-[1.875rem] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[2.5rem] sm:leading-[1.1]"
          >
            {search ? `Results for “${search.query}”` : "Find something to watch"}
          </h1>

          {/* The rows are the other half of browse, and a result set is a detour
              from them. Without this, the only route back was to empty the
              field and submit, which the interface never said. The other
              search states carry their own action in the panel, so repeating
              it here would put two controls with one label on one screen. */}
          {search && search.titles.length > 0 ? (
            <Link
              href="/browse"
              className="rounded text-sm font-medium text-muted underline underline-offset-4 hover:text-foreground"
            >
              <span aria-hidden="true">←</span> Browse the lists
            </Link>
          ) : null}
        </div>

        {search ? (
          resultPageLine ? (
            <p id="results-page" className="mt-2 text-sm text-muted">
              {resultPageLine}
            </p>
          ) : null
        ) : (
          <p className="mt-3 max-w-[46ch] text-base leading-relaxed text-muted sm:max-w-[58ch]">
            {unconfigured
              ? "TMDB fills these lists."
              : "What’s popular, what’s coming, and what’s still airing."}
          </p>
        )}
      </div>

      <form
        action="/browse"
        method="get"
        role="search"
        className="mt-7 flex max-w-2xl flex-col gap-2 sm:mt-8 sm:flex-row"
      >
        <label htmlFor="q" className="sr-only">
          Search films and shows
        </label>
        <Input
          id="q"
          name="q"
          type="search"
          defaultValue={query}
          placeholder="Search films and shows"
          autoComplete="off"
          className="h-11 sm:flex-1"
        />
        <Button type="submit" size="lg" className="h-11 w-full sm:w-auto">
          Search
        </Button>
      </form>

      {search ? <SearchResults search={search} isAdmin={isAdmin} /> : null}

      {unconfigured ? (
        <div className="mt-10 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
          {/* The subtitle above already says what these lists are for. The
              panel's job is the cause, and it is the same cause the search and
              title panels name, in the same words. */}
          <p className="text-sm text-foreground">TMDB isn’t connected.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {isAdmin
              ? "A key in Settings is all it takes."
              : "Ask your admin to connect TMDB in Settings."}
          </p>
          {isAdmin ? (
            <Link
              href="/settings"
              className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
            >
              Open settings
            </Link>
          ) : null}
        </div>
      ) : null}

      {!search && !unconfigured ? (
        <div className="mt-10 sm:mt-12">
          {rows.map((row, index) => (
            <PosterRow key={row.id} row={row} priority={index === 0} />
          ))}
        </div>
      ) : null}

      {!search && retryable ? (
        <p className="mt-10 text-sm text-muted">
          Some lists may be out of date.{" "}
          <Link href="/browse?refresh=1" className="font-medium text-foreground underline underline-offset-4">
            Try again
          </Link>
        </p>
      ) : null}
    </main>
  );
}

function searchHref(query: string, page: number): string {
  const encoded = encodeURIComponent(query);
  return page > 1 ? `/browse?q=${encoded}&page=${page}` : `/browse?q=${encoded}`;
}

function SearchResults({
  search,
  isAdmin,
}: {
  search: Awaited<ReturnType<typeof searchTitles>>;
  isAdmin: boolean;
}) {
  const { query, titles, page, totalPages, state } = search;

  return (
    <section aria-labelledby="results-heading" className="mt-8 sm:mt-10">
      {state === "unconfigured" ? (
        <div className="mt-4 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">TMDB isn’t connected.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {isAdmin
              ? "A key in Settings is all it takes."
              : "Ask your admin to connect TMDB in Settings."}
          </p>
          {isAdmin ? (
            <Link
              href="/settings"
              className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
            >
              Open settings
            </Link>
          ) : null}
        </div>
      ) : state === "error" ? (
        <div className="mt-4 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">Search didn’t answer.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            TMDB may be having a moment. Try again, or browse the lists instead.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href={searchHref(query, page)}
              className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
            >
              Try again
            </Link>
            <Link
              href="/browse"
              className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
            >
              Browse the lists
            </Link>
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
            <PosterWall titles={titles} />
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