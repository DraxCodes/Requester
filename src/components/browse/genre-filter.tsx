import Link from "next/link";
import { filterHref, type BrowseFilter } from "@/lib/browse-filter";
import {
  FEATURED_GENRES,
  GENRES,
  genreBySlug,
  type GenreDef,
  type GenreSort,
} from "@/lib/genres";
import { cn } from "@/lib/utils";
import { chipClass } from "./chip";

/**
 * The genre menu.
 *
 * Links, not a select and not a client toggle: the genre is URL state, exactly
 * like `?type=` and `?q=`. The featured row keeps the common genres one tap
 * away; the native `<details>` disclosure reaches every catalogue genre without
 * a second screen, a menu library or JavaScript. A `<summary>` is already a
 * keyboard-operable control, so the no-JS path is the only path.
 *
 * `All genres` is the "no genre" chip. Its name says what it widens to, rather
 * than borrowing the type filter's `All` and making two controls with one word
 * on one page.
 *
 * A genre page draws its cuts as sibling rails rather than a sort chip row, so
 * this component no longer owns an order switch: the old `?sort=upcoming` deep
 * link still works in the URL, and the default view is the full shelf of cuts.
 *
 * The disclosure lists the genres the featured row does not, so no genre is
 * missing a path and none appears twice.
 */
export function GenreFilter({
  filter,
  genre,
  sort,
  season,
}: {
  filter: BrowseFilter;
  genre: GenreDef | null;
  sort: GenreSort;
  /** Active season slug, when browsing a seasonal collection. */
  season?: string | null;
}) {
  const others = GENRES.filter((candidate) => !FEATURED_GENRES.includes(candidate.slug));
  const isOtherActive = genre !== null && others.some((candidate) => candidate.slug === genre.slug);

  return (
    <nav aria-label="Filter by genre" className="mt-3 sm:mt-4">
      <ul role="list" className="flex flex-wrap items-center gap-2">
        <li>
          <GenreChip
            href={filterHref({ path: "/browse", filter })}
            active={genre === null && !season}
            label="All genres"
          />
        </li>
        {FEATURED_GENRES.map((slug) => {
          const definition = genreBySlug(slug);
          if (!definition) return null;
          return (
            <li key={slug}>
              <GenreChip
                href={filterHref({ path: "/browse", filter, genre: slug })}
                active={genre?.slug === slug}
                label={definition.label}
              />
            </li>
          );
        })}
      </ul>

      {genre && sort === "upcoming" ? (
        <p className="mt-2.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
          <span>Showing coming soon only.</span>
          <Link
            href={filterHref({ path: "/browse", filter, genre: genre.slug })}
            className="rounded font-medium text-foreground underline underline-offset-4 hover:text-accent"
          >
            All cuts
          </Link>
        </p>
      ) : null}

      <details open={isOtherActive} className="mt-3 text-sm">
        <summary className="cursor-pointer rounded text-muted hover:text-foreground">
          {isOtherActive && genre ? `More genres · ${genre.label}` : "More genres"}
        </summary>
        <ul role="list" className="mt-2 flex flex-wrap gap-x-3 gap-y-2">
          {others.map((definition) => (
            <li key={definition.slug}>
              <Link
                href={filterHref({
                  path: "/browse",
                  filter,
                  genre: definition.slug,
                })}
                aria-current={genre?.slug === definition.slug ? "true" : undefined}
                className={cn(
                  "rounded underline-offset-4 hover:text-foreground hover:underline",
                  genre?.slug === definition.slug
                    ? "font-medium text-foreground"
                    : "text-muted",
                )}
              >
                {definition.label}
              </Link>
            </li>
          ))}
        </ul>
      </details>
    </nav>
  );
}

function GenreChip({
  href,
  active,
  label,
}: {
  href: string;
  active: boolean;
  label: string;
}) {
  return (
    <Link href={href} aria-current={active ? "true" : undefined} className={chipClass(active)}>
      {label}
    </Link>
  );
}
