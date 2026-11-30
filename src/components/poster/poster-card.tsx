import Link from "next/link";
import { cardGenreLabel } from "@/lib/genres";
import { integrationLabel } from "@/lib/integration";
import { availabilityKey, availabilityName, type ArrPresenceMap, type AvailabilityMap } from "@/lib/library";
import { posterUrl } from "@/lib/poster";
import { integrationFor } from "@/lib/request-copy";
import type { ShelfTitle } from "@/server/metadata";
import { AvailabilityTag } from "./availability-tag";

/**
 * One title on the wall, and the way into its detail page.
 *
 * The box is sized by `aspect-[2/3]` before any bytes arrive, and both images
 * fill it absolutely, so the grid is complete at first paint and nothing moves
 * when the posters land. The w92 image sits behind a blur as the placeholder;
 * the full poster paints over it when decoded. No client JavaScript is involved.
 *
 * The whole card is one link, not a poster link plus a title link: six stops for
 * four cards is a keyboard tax, and the card has one destination. The link takes
 * its accessible name from `aria-label`, so a screen reader hears the title once
 * instead of the alt text, the caption and the meta row in sequence.
 *
 * `availability` is the page's one batch read, keyed by `mediaType:tmdbId`. A
 * card never asks the database or Plex for itself. `arrPresence` is the second
 * batch, from the cached arr index; Plex wins when both claim the title.
 */
export function PosterCard({
  title,
  priority = false,
  availability,
  arrPresence,
}: {
  title: ShelfTitle;
  priority?: boolean;
  availability?: AvailabilityMap;
  arrPresence?: ArrPresenceMap;
}) {
  const full = posterUrl(title.posterPath, "w342");
  const retina = posterUrl(title.posterPath, "w500");
  const blur = posterUrl(title.posterPath, "w92");
  const kind = title.mediaType === "tv" ? "Series" : "Film";
  const genre = cardGenreLabel(title);
  const label = `${title.title}${title.year ? ` (${title.year})` : ""}`;
  const key = availabilityKey(title.mediaType, title.tmdbId);
  const sources = availability?.get(key) ?? [];
  const ownedName = availabilityName(sources);
  const arrType = sources.length === 0 && arrPresence?.has(key) ? integrationFor(title.mediaType) : null;
  const arrName = arrType ? `in ${integrationLabel(arrType)}` : null;
  const accessibleName = [label, genre, ownedName, arrName].filter(Boolean).join(", ");
  const meta = [title.year ?? "—", kind, genre].filter(Boolean).join(" · ");

  return (
    // A grid cell stretches to its row's height, so a column with the title in a
    // fixed two-line box and the meta row pushed to the bottom keeps `2021 · Film`
    // on one baseline across the row — one-line titles reserve the same height.
    <li className="flex min-w-0 flex-col">
      <Link
        href={`/browse/${title.mediaType}/${title.tmdbId}`}
        aria-label={accessibleName}
        className="group flex min-w-0 flex-1 flex-col rounded-[var(--radius)]"
      >
        <div className="relative aspect-[2/3] w-full shrink-0 overflow-hidden rounded-[var(--radius)] border border-border bg-elevated transition-colors group-hover:border-muted">
          {blur ? (
            <img
              src={blur}
              alt=""
              aria-hidden="true"
              loading={priority ? "eager" : "lazy"}
              decoding="async"
              className="absolute inset-0 h-full w-full scale-110 object-cover blur-xl"
            />
          ) : null}

          {full ? (
            <img
              src={full}
              srcSet={retina ? `${full} 1x, ${retina} 2x` : undefined}
              alt={`${title.title}${title.year ? ` (${title.year})` : ""} poster`}
              loading={priority ? "eager" : "lazy"}
              decoding="async"
              fetchPriority={priority ? "high" : "auto"}
              data-poster-image=""
              className="relative h-full w-full object-cover"
            />
          ) : (
            <span
              aria-hidden="true"
              className="absolute inset-0 flex items-end p-3 text-4xl font-semibold text-muted/40"
            >
              {title.title.slice(0, 1)}
            </span>
          )}

          <AvailabilityTag sources={sources} arrType={arrType} />
        </div>

        <h2 className="mt-2 line-clamp-2 min-h-[2lh] text-sm font-medium leading-snug text-foreground group-hover:underline group-hover:underline-offset-4">
          {title.title}
        </h2>
        <p className="mt-auto line-clamp-1 pt-0.5 text-xs text-muted">{meta}</p>
      </Link>
    </li>
  );
}