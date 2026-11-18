import type { ShelfTitle } from "@/server/metadata";
import { PosterCard } from "./poster-card";

/** The poster wall. Two columns at 375, four by 900; every box is 2:3. */
export function PosterWall({ titles }: { titles: ShelfTitle[] }) {
  return (
    <ul
      role="list"
      className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 sm:gap-x-5 md:grid-cols-4 xl:grid-cols-5"
    >
      {titles.map((title, index) => (
        <PosterCard
          key={`${title.mediaType}-${title.tmdbId}`}
          title={title}
          // The first row is above the fold at every declared width; below it,
          // lazy loading is the honest default.
          priority={index < 4}
        />
      ))}
    </ul>
  );
}