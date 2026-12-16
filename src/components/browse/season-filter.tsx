import Link from "next/link";
import { filterHref, type BrowseFilter } from "@/lib/browse-filter";
import type { SeasonDef } from "@/lib/seasons";
import { chipClass } from "./chip";

/**
 * The seasonal chip group.
 *
 * Rendered only while at least one collection is in season (the page passes
 * the active seasons from the same UTC clock the metadata seam uses), so the
 * default browse page is unchanged outside the calendar windows. Links, like
 * every other chip: `?season=<slug>` is URL state, and the group is a sibling
 * navigation landmark to the kind and genre menus.
 */
export function SeasonFilter({
  filter,
  seasons,
  current,
}: {
  filter: BrowseFilter;
  seasons: readonly SeasonDef[];
  current: string | null;
}) {
  if (seasons.length === 0) return null;

  return (
    <nav aria-label="Seasonal collections" className="mt-3 sm:mt-4">
      <ul role="list" className="flex flex-wrap items-center gap-2">
        {seasons.map((season) => {
          const active = current === season.slug;
          return (
            <li key={season.slug}>
              <Link
                href={filterHref({ path: "/browse", filter, season: season.slug })}
                aria-current={active ? "true" : undefined}
                className={chipClass(active)}
              >
                {season.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
