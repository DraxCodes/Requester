import type { ArrPresenceMap, AvailabilityMap } from "@/lib/library";
import type { ShelfTitle } from "@/server/metadata";
import { PosterCard } from "./poster-card";

/**
 * The poster wall. Two columns at 375, four by 900; every box is 2:3.
 *
 * `priority` belongs to the page, not the wall: on `/browse` the first row is
 * above the fold and the rows under it are not, so only that row loads eagerly.
 * `availability` is the page's one batch read and is passed through untouched.
 */
export function PosterWall({
  titles,
  priority = true,
  availability,
  arrPresence,
}: {
  titles: ShelfTitle[];
  priority?: boolean;
  availability?: AvailabilityMap;
  arrPresence?: ArrPresenceMap;
}) {
  return (
    <ul
      role="list"
      className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 sm:gap-x-5 md:grid-cols-4 xl:grid-cols-5"
    >
      {titles.map((title, index) => (
        <PosterCard
          key={`${title.mediaType}-${title.tmdbId}`}
          title={title}
          availability={availability}
          arrPresence={arrPresence}
          // The first row is above the fold at every declared width; below it,
          // lazy loading is the honest default.
          priority={priority && index < 4}
        />
      ))}
    </ul>
  );
}