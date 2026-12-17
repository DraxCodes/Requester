import Link from "next/link";
import { after } from "next/server";
import { TypeFilter } from "@/components/browse/type-filter";
import type { RailSection } from "@/components/poster/poster-rail";
import { PosterRails } from "@/components/poster/poster-rails";
import { RetryButton } from "@/components/ui/retry-button";
import { filterHref, parseBrowseFilter, subtitleFor, withRefresh, type BrowseFilter } from "@/lib/browse-filter";
import { getSessionUser } from "@/server/auth/session";
import { arrPresenceForTitles, ensureArrPresenceFresh } from "@/server/arr";
import {
  availabilityForTitles,
  hydrateRecentAdditions,
  recentAdditionsForShelf,
} from "@/server/library";
import { getBrowseSections, sectionsOutlook } from "@/server/metadata";
import { ShelfSearch } from "./shelf-search";

export const dynamic = "force-dynamic";
export const metadata = { title: "Requester" };

/**
 * The shelf.
 *
 * Server-rendered from the metadata cache: three rails are in the first paint,
 * with no spinner and no client fetch. It used to be one 24-poster wall, which
 * is where the page's length came from — the same titles now sit in one rail
 * each, with a kind filter over the whole page.
 *
 * Search narrows the rails that are already on screen; full-catalogue search
 * belongs to `/browse`.
 */
export default async function ShelfPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; refresh?: string; type?: string }>;
}) {
  const { q, refresh, type } = await searchParams;
  const query = (q ?? "").trim();
  const filter = parseBrowseFilter(type);
  const sections = await getBrowseSections({ filter, force: refresh === "1" });
  const current = await getSessionUser();
  const isAdmin = current?.role === "admin";

  const needle = query.toLowerCase();
  // A rail with no match is the search's answer, not a failure: it leaves the
  // page instead of standing there empty saying "TMDB didn't answer".
  const shown = needle
    ? sections
        .map((section) => ({
          ...section,
          titles: section.titles.filter((title) => title.title.toLowerCase().includes(needle)),
        }))
        .filter((section) => section.titles.length > 0)
    : sections;

  // The shelf's own row, read from the media server rather than TMDB. It takes
  // the same two questions as the lists below it: the type filter narrows the
  // read and a search narrows what is drawn — a rail that ignored the query
  // would keep showing titles under "Nothing matches".
  const recent = recentAdditionsForShelf({ mediaType: mediaTypeFor(filter) });
  const recentTitles = needle
    ? recent.titles.filter((title) => title.title.toLowerCase().includes(needle))
    : recent.titles;
  // Three ways for the rail to be absent, and none of them is a failure state:
  // no server saved, a filter or search that leaves nothing, or a server that
  // has never reported an added date. The shelf's rule for every rail is the
  // same — an empty list leaves the page rather than standing there apologising.
  const recentRail: RailSection | null =
    recentTitles.length > 0
      ? {
          id: "recent",
          label: "Just added",
          titles: recentTitles,
          state: "fresh",
        }
      : null;

  const hasTmdbLists = sections.some((section) => section.titles.length > 0);
  const hasRecent = recent.titles.length > 0;
  // "Just added" leads: what arrived for us is why the page gets opened, and
  // what is trending is what you read when nothing arrived. When TMDB has no
  // lists at all (unconfigured or failed), omit empty TMDB shells so the single
  // notice below speaks once instead of repeating per rail.
  const tmdbRails = hasTmdbLists ? shown : [];
  const rails: RailSection[] = recentRail ? [recentRail, ...tmdbRails] : tmdbRails;
  const matches = new Set(
    rails.flatMap((section) => section.titles.map((title) => `${title.mediaType}:${title.tmdbId}`)),
  ).size;
  const hasRails = matches > 0;
  // One batch read for every card the page is about to draw. A card never asks
  // the library for itself.
  const drawn = rails.flatMap((section) => section.titles);
  const availability = availabilityForTitles(drawn);
  // The second batch: what Radarr/Sonarr already track. The index is refreshed
  // after the response, never before it, so a cold index costs a page view's
  // worth of tags rather than a five-second wait.
  const arrPresence = arrPresenceForTitles(drawn);
  // Both follow-up reads happen after the response: the posters a first visit
  // could not draw (six at most) and the arr index. Neither may delay the page
  // it was born from, and a failure in one must not block the other.
  after(async () => {
    await Promise.allSettled([
      hydrateRecentAdditions(recent.missing),
      ensureArrPresenceFresh(),
    ]);
  });
  const outlook = sectionsOutlook(sections);
  const filterOffered =
    hasRecent || filter !== "all" || sections.some((section) => section.state !== "unconfigured");
  const retryable = sections.some(
    (section) => section.state === "error" || section.state === "stale",
  );
  const retryHref = withRefresh(filterHref({ path: "/", filter, q: query }));

  return (
    <main
      className={`mx-auto w-full max-w-7xl px-4 pb-24 sm:px-6 ${hasRails ? "pt-12 sm:pt-16" : "pt-20 sm:pt-32"}`}
    >
      <div className={hasRails ? "max-w-2xl" : "max-w-xl"}>
        <h1 className="text-balance text-[1.875rem] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[2.5rem] sm:leading-[1.1]">
          What are we watching next?
        </h1>
        <p className="mt-3 max-w-[46ch] text-base leading-relaxed text-muted sm:max-w-[58ch]">
          {/* The description belongs to TMDB's lists when present; when only the
              library's "Just added" rail is available, describe it honestly
              instead of promising TMDB lists that aren't loaded. */}
          {hasTmdbLists ? (
            <>
              {subtitleFor(filter)}{" "}
              <Link
                href="/browse"
                className="whitespace-nowrap font-medium text-foreground underline underline-offset-4 hover:text-accent"
              >
                Browse all
              </Link>
            </>
          ) : hasRecent ? (
            outlook === "unconfigured" && isAdmin ? (
              "Recently added to your library — connect TMDB to fill the discovery lists."
            ) : (
              "Recently added to your library."
            )
          ) : (
            emptyLine(outlook, isAdmin)
          )}
        </p>

        <div className="mt-7 sm:mt-8">
          <ShelfSearch key={`${query}:${filter}`} initialQuery={query} filter={filter} />
        </div>

        {query ? (
          <div className="mt-4 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
            <p className="text-muted">
              {hasRails
                ? `${matches} ${matches === 1 ? "title" : "titles"} match “${query}”.`
                : `Nothing matches “${query}”.`}
            </p>
            {/* The search is a narrowing of the filter, so clearing it keeps the
                filter: "films, no search" is a page someone can be on. */}
            <Link
              href={filterHref({ path: "/", filter })}
              className="rounded font-medium text-foreground underline underline-offset-4 hover:text-accent"
            >
              Clear the search
            </Link>
            {/* The shelf can only narrow the titles it already has. When that
                misses, the catalogue search is one link away rather than a dead
                end that reads as "this title does not exist". */}
            <Link
              href={`/browse?q=${encodeURIComponent(query)}`}
              className="rounded font-medium text-foreground underline underline-offset-4 hover:text-accent"
            >
              Search all of TMDB
            </Link>
          </div>
        ) : null}
      </div>

      {filterOffered ? <TypeFilter path="/" filter={filter} q={query} /> : null}

      {hasRails ? (
        <PosterRails sections={rails} availability={availability} arrPresence={arrPresence} />
      ) : null}

      {hasTmdbLists && hasRails && retryable ? (
        <p className="mt-8 text-sm text-muted">
          Showing the lists we saved earlier — TMDB didn’t answer just now.{" "}
          {refresh === "1" ? (
            <RetryButton variant="inline" />
          ) : (
            <Link
              href={retryHref}
              className="font-medium text-foreground underline underline-offset-4 hover:text-accent"
            >
              Try again
            </Link>
          )}
        </p>
      ) : null}

      {/* A search that matches nothing is answered by the line above, not by a
          second panel saying the lists are empty. When TMDB has no lists (even
          if Plex "Just added" is present), keep the Integrations / retry notice
          visible so the user can configure or retry TMDB. */}
      {!hasTmdbLists && !query ? (
        <EmptyShelfNotice state={outlook} isAdmin={isAdmin} filter={filter} isRefresh={refresh === "1"} />
      ) : null}
    </main>
  );
}

/**
 * The shelf's filter, as the media library spells it. The two vocabularies are
 * deliberately separate: the filter is a page cut ("films"), the library speaks
 * TMDB's `media_type` ("movie").
 */
function mediaTypeFor(filter: BrowseFilter): "movie" | "tv" | undefined {
  if (filter === "films") return "movie";
  if (filter === "series") return "tv";
  return undefined;
}

function emptyLine(
  state: "fresh" | "stale" | "unconfigured" | "error",
  isAdmin: boolean,
): string {
  // The thesis line survives every empty state, because it is the product, not a
  // status message: the shelf is where you go to find something. Each state only
  // gains the one clause that tells you why it is bare or what to do about it.
  if (state === "unconfigured") {
    return isAdmin
      ? "Nothing requested yet — connect TMDB and go find something."
      : "Nothing requested yet. Ask your admin to connect TMDB.";
  }
  // With the notice below already naming the failure, repeating it here would be
  // the same sentence twice; the thesis line is what keeps the page in voice.
  if (state === "error") return "Nothing requested yet.";
  return "Nothing requested yet — go find something.";
}

function EmptyShelfNotice({
  state,
  isAdmin,
  filter,
  isRefresh = false,
}: {
  state: "fresh" | "stale" | "unconfigured" | "error";
  isAdmin: boolean;
  /** A retry keeps the cut the person was looking at. */
  filter: BrowseFilter;
  isRefresh?: boolean;
}) {
  if (state === "unconfigured" && !isAdmin) return null;

  // A shelf that reached TMDB and found nothing is not a failure, and the copy
  // must not borrow the failure voice: "couldn't reach TMDB" under a working key
  // sends an admin to check a key that is fine.
  if (state === "fresh") {
    return (
      <div className="mt-10 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
        <p className="text-sm text-foreground">The lists are empty.</p>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          TMDB had nothing to show this week. The catalogue is still there.
        </p>
        <Link
          href="/browse"
          className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
        >
          Browse the catalogue
        </Link>
      </div>
    );
  }

  return (
    <div className="mt-10 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
      {state === "unconfigured" ? (
        <>
          {/* Name what the setting does, not what the shelf will contain: under
              "Nothing requested yet" a promise of "what everyone is watching"
              reads as content that is missing, and the button beside it opens a
              key form rather than the thing it described. */}
          <p className="text-sm text-foreground">TMDB fills these lists.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Integrations also holds the Radarr and Sonarr keys.
          </p>
          <Link
            href="/settings/integrations"
            className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
          >
            Open integrations
          </Link>
        </>
      ) : (
        <>
          <p className="text-sm text-foreground">The lists couldn’t reach TMDB.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {isAdmin
              ? "Check the key in Integrations, then try again."
              : "Try again in a moment. If it keeps happening, ask your admin to check the TMDB key."}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            {isRefresh ? (
              <RetryButton />
            ) : (
              <Link
                href={withRefresh(filterHref({ path: "/", filter }))}
                className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
              >
                Try again
              </Link>
            )}
            {/* One dead endpoint is not a dead catalogue: the rows and the
                search travel different URLs, so browse can still answer while
                the shelf's lists do not. Without this, the only routes out of a
                shelf failure were Integrations and a retry of the same call. */}
            <Link
              href="/browse"
              className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
            >
              Browse the catalogue
            </Link>
            {isAdmin ? (
              <Link
                href="/settings/integrations"
                className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
              >
                Open integrations
              </Link>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}