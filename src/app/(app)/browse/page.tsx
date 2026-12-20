import Link from "next/link";
import { after } from "next/server";
import { BrowseSearch } from "@/components/browse/browse-search";
import { GenreFilter } from "@/components/browse/genre-filter";
import { SeasonFilter } from "@/components/browse/season-filter";
import { TypeFilter } from "@/components/browse/type-filter";
import { PosterRails } from "@/components/poster/poster-rails";
import { RetryButton } from "@/components/ui/retry-button";
import {
  filterHref,
  parseBrowseFilter,
  parseBrowseGenre,
  parseBrowseSeason,
  parseGenreSort,
  subtitleFor,
  withRefresh,
} from "@/lib/browse-filter";
import { genreBySlug, genreMissingKindCopy, genreSubtitle } from "@/lib/genres";
import {
  activeSeasons,
  isSeasonActive,
  seasonBySlug,
  seasonOffSeasonNote,
  seasonReturnStart,
} from "@/lib/seasons";
import { INTEGRATIONS_HINT } from "@/lib/request-copy";
import { getSessionUser } from "@/server/auth/session";
import { arrPresenceForTitles, ensureArrPresenceFresh } from "@/server/arr";
import { availabilityForTitles } from "@/server/library";
import { getBrowseSections, searchTitles } from "@/server/metadata";
import { SearchResults, parseHidePlex, parseSearchSort } from "./search-results";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; genre?: string; season?: string }>;
}) {
  const { q, genre: rawGenre, season: rawSeason } = await searchParams;
  const query = (q ?? "").trim();
  if (query) return { title: `Results for “${query}” — Requester` };
  const seasonDef = seasonBySlug(parseBrowseSeason(rawSeason));
  if (seasonDef) return { title: `${seasonDef.label} — Requester` };
  const genreDef = genreBySlug(parseBrowseGenre(rawGenre));
  if (genreDef) return { title: `${genreDef.label} — Requester` };
  return { title: "Browse — Requester" };
}

/**
 * Browse: the shelf's rails, or a page of catalogue search results.
 *
 * The URL is the state (lane 1 spec, D1-A): `?q=`, `?page=` and `?type=` are the
 * only query state, and the server renders whatever they say. There is no client
 * component and no `/api/browse` route, so a first paint, a deep link and a
 * back-button restore all cross the same seam — and the form is a real GET form,
 * which is why it works with JavaScript unavailable.
 */
export default async function BrowsePage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    page?: string;
    refresh?: string;
    type?: string;
    genre?: string;
    sort?: string;
    season?: string;
    hidePlex?: string;
  }>;
}) {
  const {
    q,
    page: rawPage,
    refresh,
    type,
    genre: rawGenre,
    sort: rawSort,
    season: rawSeason,
    hidePlex: rawHidePlex,
  } = await searchParams;
  const query = (q ?? "").trim();
  const requesting = query.length > 0;
  const page = Number.parseInt(rawPage ?? "1", 10) || 1;
  const filter = parseBrowseFilter(type);
  const searchSort = parseSearchSort(rawSort);
  const hidePlex = parseHidePlex(rawHidePlex);
  const season = parseBrowseSeason(rawSeason);
  const seasonDef = seasonBySlug(season);
  // A valid season owns the page when a URL carries both: the seasonal chip
  // stays current, `filterHref` already spells season-only links, and the
  // heading, subtitle and rails all read the same choice.
  const genre = seasonDef ? null : parseBrowseGenre(rawGenre);
  const sort = parseGenreSort(rawSort);
  const definition = genreBySlug(genre);
  // One clock for the page and the seam: the chip group and the rails must
  // agree which collections are in season on this request.
  const now = new Date();
  const inSeason = activeSeasons(now);
  const seasonActive = seasonDef !== null && isSeasonActive(seasonDef, now);

  const search = requesting ? await searchTitles({ query, page }) : null;
  const sections = search
    ? []
    : await getBrowseSections({
        filter,
        genre,
        sort,
        season,
        withSeasonPreview: definition === null && seasonDef === null,
        now,
        force: refresh === "1",
      });
  // One batch for whichever surface is about to draw: search results or rails.
  const drawn = search ? search.titles : sections.flatMap((section) => section.titles);
  const availability = availabilityForTitles(drawn);
  // The cached arr index, read from SQLite. It is refreshed after the response
  // so a cold index costs a page view's tags, never a page-view wait.
  const arrPresence = arrPresenceForTitles(drawn);
  after(() => ensureArrPresenceFresh());

  const current = await getSessionUser();
  const isAdmin = current?.role === "admin";

  // Every rail sharing one cause is one sentence, not three: the empty shelf
  // already states this in the same voice, and three identical notices would
  // read as three failures.
  const unconfigured = sections.length > 0 && sections.every((section) => section.state === "unconfigured");
  const retryable = sections.some((section) => section.state === "error" || section.state === "stale");
  const fresh = sections.length > 0 && sections.every((section) => section.state === "fresh");
  const hasRails = sections.some((section) => section.titles.length > 0);
  // The catalogue knows a genre has no series (Horror) or no films (Kids). That
  // is an answer, not a failed fetch, so it gets its own panel and never the
  // "couldn't reach TMDB" voice.
  const genreMissing = !search && definition ? genreMissingKindCopy(definition, filter) : null;
  const noGenreRows = genreMissing !== null && sections.length === 0;
  const seasonOffSeason = !search && seasonDef !== null && !seasonActive;

  // A one-kind genre under the wrong kind filter has no rail to describe; the
  // panel below explains why, so the subtitle is omitted rather than rendered as
  // an empty paragraph with a margin.
  const subtitle = search
    ? null
    : unconfigured
      ? "TMDB fills these lists."
      : seasonDef
        ? seasonActive
          ? filter === "films"
            ? `${seasonDef.label} films.`
            : filter === "series"
              ? `${seasonDef.label} series.`
              : seasonDef.tagline
          : seasonOffSeasonNote(seasonDef)
        : definition
          ? genreSubtitle(definition, filter, sort)
          : subtitleFor(filter);

  const refreshHref = withRefresh(
    filterHref({ path: "/browse", filter, genre, sort, season }),
  );

  // A search is a different state, not a section of this one, so it owns the
  // page's heading. Leaving "Find something to watch" and the rails' subtitle on
  // screen while the rails are gone told the user the page had not changed - the
  // gate named that as the first flaw holding lane 1 at 7.
  const resultPageLine =
    search && search.state === "fresh" && search.totalPages > 1 && search.page <= search.totalPages
      ? `Page ${search.page} of ${search.totalPages}`
      : null;

  return (
    <main className="mx-auto w-full max-w-7xl px-4 pb-24 pt-12 sm:px-6 sm:pt-16">
      <div className="max-w-2xl">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h1
            id={search ? "results-heading" : undefined}
            className="text-balance text-[1.875rem] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[2.5rem] sm:leading-[1.1]"
          >
            {search ? `Results for “${search.query}”` : definition ? definition.label : seasonDef ? seasonDef.label : "Find something to watch"}
          </h1>

          {/* The rails are the other half of browse, and a result set is a detour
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
        ) : subtitle ? (
          <p className="mt-3 max-w-[46ch] text-base leading-relaxed text-muted sm:max-w-[58ch]">
            {subtitle}
          </p>
        ) : null}
      </div>

      <BrowseSearch
        key={query}
        initialQuery={query}
        filter={filter}
        genre={genre}
        sort={sort}
        season={season}
      />

      {search ? (
        <SearchResults
          search={search}
          isAdmin={isAdmin}
          availability={availability}
          arrPresence={arrPresence}
          filter={filter}
          sort={searchSort}
          hidePlex={hidePlex}
        />
      ) : null}

      {unconfigured ? (
        <div className="mt-10 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
          {/* The subtitle above already says what these lists are for. The
              panel's job is the cause, and it is the same cause the search and
              title panels name, in the same words. */}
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
          ) : null}
        </div>
      ) : null}

      {/* Offered after a failure too: when both rows of the current cut fail, the
          chips are the way back to a cut that may still answer. Hidden only when
          the page cannot be filtered at all (a search owns it, or no key). */}
      {!search && !unconfigured ? (
        <>
          {!seasonOffSeason || inSeason.length > 0 ? (
            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 sm:mt-8">
              {!seasonOffSeason ? (
                <TypeFilter
                  path="/browse"
                  filter={filter}
                  genre={genre}
                  sort={sort}
                  season={season}
                  className="mt-0 sm:mt-0"
                />
              ) : null}
              {!seasonOffSeason && inSeason.length > 0 ? (
                <span aria-hidden="true" className="hidden h-5 w-px bg-border sm:block" />
              ) : null}
              <SeasonFilter
                filter={filter}
                seasons={inSeason}
                current={season}
                className="mt-0 sm:mt-0"
              />
            </div>
          ) : null}
          <GenreFilter filter={filter} genre={definition} sort={sort} season={season} />
        </>
      ) : null}

      {/* One panel for a page with no rails, positioned below the filter chips
          consistently with the missing-kind and off-season panels. */}
      {!search && !unconfigured && !seasonOffSeason && !hasRails && !noGenreRows ? (
        <div className="mt-10 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">
            {fresh ? "The lists are empty." : "The lists couldn’t reach TMDB."}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {fresh
              ? "TMDB had nothing to show this week. The catalogue is still there."
              : isAdmin
                ? "Check the key in Integrations, then try again."
                : "Try again in a moment. If it keeps happening, ask your admin to check the TMDB key."}
          </p>
          {/* A fresh, empty list answered: TMDB had nothing, so Settings is the
              wrong door and a retry asks the same question again. */}
          {fresh ? null : (
            <div className="mt-4 flex flex-wrap gap-3">
              {refresh === "1" ? (
                <RetryButton />
              ) : (
                <Link
                  href={refreshHref}
                  className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
                >
                  Try again
                </Link>
              )}
            </div>
          )}
        </div>
      ) : null}

      {seasonOffSeason && seasonDef ? (
        <div className="mt-8 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">This collection is out of season.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {seasonDef.label} runs from {seasonReturnStart(seasonDef)}. It stays here for a link
            to come back to, and fills in when the calendar says it is time.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href="/browse"
              className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
            >
              Browse everything
            </Link>
          </div>
        </div>
      ) : null}

      {noGenreRows && genreMissing ? (
        <div className="mt-10 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">{genreMissing.title}</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">{genreMissing.body}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href={filterHref({
                path: "/browse",
                filter: filter === "series" ? "films" : "series",
                genre,
                sort,
              })}
              className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
            >
              {filter === "series" ? "See the films" : "See the series"}
            </Link>
            <Link
              href={filterHref({ path: "/browse", filter: "all", genre, sort })}
              className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
            >
              See both
            </Link>
          </div>
        </div>
      ) : null}

      {!search && hasRails ? (
        <PosterRails
          sections={sections}
          availability={availability}
          arrPresence={arrPresence}
        />
      ) : null}

      {!search && hasRails && retryable ? (
        <p className="mt-10 text-sm text-muted">
          Some lists may be out of date.{" "}
          {refresh === "1" ? (
            <RetryButton variant="inline" />
          ) : (
            <Link
              href={refreshHref}
              className="font-medium text-foreground underline underline-offset-4 hover:text-accent"
            >
              Try again
            </Link>
          )}
        </p>
      ) : null}
    </main>
  );
}