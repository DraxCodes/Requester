import Link from "next/link";
import { posterUrl } from "@/lib/poster";
import { formatEpisodeCount } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Season } from "@/server/metadata";

/**
 * The seasons a series is made of, as covers.
 *
 * The list is free: TMDB puts every season's `poster_path` inside the same
 * `/tv/{id}` payload the title page already fetched, so the grid costs no
 * request. A season poster is the only art TMDB labels as *that season*; the
 * show's own poster repeated down the grid would identify nothing, so a season
 * without one falls back to a typographic `S3` (Specials keeps its name).
 *
 * A wrapped grid rather than a rail: season 12 must be visible without a
 * horizontal hunt. The whole card is one link, and DOM order is season order.
 *
 * A single-season series keeps one card labelled **Episodes** — today's word —
 * because a grid of one is furniture.
 */
export function SeasonList({ tmdbId, seasons }: { tmdbId: number; seasons: Season[] }) {
  if (seasons.length === 0) return null;

  const single = seasons.length === 1;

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
        className={cn(
          "mt-4 sm:mt-5",
          single ? "max-w-[9rem]" : "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4 sm:gap-x-5 lg:grid-cols-5",
        )}
      >
        {seasons.map((season) => (
          <SeasonCard key={season.number} tmdbId={tmdbId} season={season} single={single} />
        ))}
      </ul>

      {/* The cards say "season" and the chip says "series"; without this line the
          cards read as something to choose before asking. It states a fact and
          offers no control — lane 2's request path is unchanged. */}
      <p data-season-scope="" className="mt-4 text-sm text-muted">
        Asking for a series requests every season.
      </p>
    </section>
  );
}

function SeasonCard({
  tmdbId,
  season,
  single,
}: {
  tmdbId: number;
  season: Season;
  single: boolean;
}) {
  const full = posterUrl(season.posterPath, "w185");
  const retina = posterUrl(season.posterPath, "w342");
  const label = single ? "Episodes" : season.name;

  return (
    <li className="flex min-w-0 flex-col">
      <Link
        href={`/browse/tv/${tmdbId}/season/${season.number}`}
        data-season-row={season.number}
        aria-label={`${label}${season.airYear ? `, ${season.airYear}` : ""}`}
        className="group flex min-w-0 flex-1 flex-col rounded-[var(--radius)]"
      >
        <div className="relative aspect-[2/3] w-full overflow-hidden rounded-[var(--radius)] border border-border bg-elevated transition-colors group-hover:border-muted">
          {full ? (
            <img
              src={full}
              srcSet={retina ? `${full} 1x, ${retina} 2x` : undefined}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              data-season-poster=""
              className="h-full w-full object-cover"
            />
          ) : (
            <span
              aria-hidden="true"
              className="absolute inset-0 flex items-center justify-center px-2 text-center text-xl font-semibold tracking-tight text-muted sm:text-2xl"
            >
              S{season.number}
            </span>
          )}
        </div>

        <p className="mt-2 line-clamp-2 min-h-[2lh] text-sm font-medium leading-snug text-foreground group-hover:underline group-hover:underline-offset-4">
          {label}
        </p>
        <p className="mt-auto pt-0.5 text-xs text-muted">
          {formatEpisodeCount(season.episodeCount, season.airYear)}
        </p>
      </Link>
    </li>
  );
}