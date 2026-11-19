import Link from "next/link";
import { formatEpisodeCount } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Season } from "@/server/metadata";

/**
 * The seasons a series is made of, as rows that lead somewhere.
 *
 * The list is free: TMDB puts it inside the same `/tv/{id}` payload the title
 * page already fetched, so naming the seasons costs no request. The episodes
 * are the expensive part and stay on the season route, one call per visit.
 *
 * A single-season series drops the heading and labels its one row **Episodes**:
 * a "Seasons" heading over a single row is furniture. The facts line above
 * already says how many seasons there are, so this block never repeats it.
 *
 * Season 0 sorts last in the parser and is named by TMDB, usually "Specials";
 * the row shows whatever name TMDB gave it rather than inventing one.
 */
export function SeasonList({ tmdbId, seasons }: { tmdbId: number; seasons: Season[] }) {
  if (seasons.length === 0) return null;

  const single = seasons.length === 1;
  // Four or fewer is a short single column; beyond that a second column keeps a
  // twenty-season series from turning the title page into a table of seasons.
  const twoColumn = seasons.length > 4;

  return (
    <section
      data-season-section=""
      aria-labelledby={single ? undefined : "seasons"}
      className="mt-10 sm:mt-12"
    >
      {single ? null : (
        <h2 id="seasons" className="text-lg font-semibold tracking-[-0.01em] text-foreground sm:text-xl">
          Seasons
        </h2>
      )}

      <ul
        role="list"
        data-season-list=""
        className={cn("mt-4 sm:mt-5", twoColumn && "sm:grid sm:grid-cols-2 sm:gap-x-8")}
      >
        {seasons.map((season) => (
          <li key={season.number} className="border-t border-border">
            <Link
              href={`/browse/tv/${tmdbId}/season/${season.number}`}
              data-season-row={season.number}
              className="flex items-baseline justify-between gap-4 px-1 py-3 hover:bg-elevated"
            >
              <span className="min-w-0 truncate text-sm font-medium text-foreground">
                {single ? "Episodes" : season.name}
              </span>
              <span className="shrink-0 text-xs text-muted">{formatEpisodeCount(season.episodeCount, season.airYear)}</span>
            </Link>
          </li>
        ))}
      </ul>

      {/* The rows say "season" and the chip says "series"; without this line the
          rows read as something to choose before asking. It states a fact and
          offers no control — lane 2's request path is unchanged. */}
      <p data-season-scope="" className="mt-3 text-sm text-muted">
        Asking for a series requests every season.
      </p>
    </section>
  );
}