import Link from "next/link";
import { filterHref, type BrowseFilter } from "@/lib/browse-filter";
import type { SeasonDef } from "@/lib/seasons";
import { cn } from "@/lib/utils";
import { chipClass } from "./chip";

/**
 * The seasonal chip group.
 *
 * Rendered only while at least one collection is in season (the page passes
 * the active seasons from the same UTC clock the metadata seam uses), so the
 * default browse page is unchanged outside the calendar windows. Links, like
 * every other chip: `?season=<slug>` is URL state, clicking an active chip
 * toggles the seasonal filter off, and the group stays a sibling navigation
 * landmark to the kind and genre menus.
 */
export function SeasonFilter({
  filter,
  seasons,
  current,
  className,
}: {
  filter: BrowseFilter;
  seasons: readonly SeasonDef[];
  current: string | null;
  className?: string;
}) {
  if (seasons.length === 0) return null;

  return (
    <nav aria-label="Seasonal collections" className={cn("mt-3 flex flex-wrap items-center gap-2 sm:mt-4", className)}>
      <span className="text-xs font-medium text-muted">In season:</span>
      <ul role="list" className="flex flex-wrap items-center gap-2">
        {seasons.map((season) => {
          const active = current === season.slug;
          return (
            <li key={season.slug}>
              <Link
                href={
                  active
                    ? filterHref({ path: "/browse", filter })
                    : filterHref({ path: "/browse", filter, season: season.slug })
                }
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
