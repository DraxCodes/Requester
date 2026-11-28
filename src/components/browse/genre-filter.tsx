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
 * The genre menu, and the order switch a selected genre needs.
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
 * The disclosure lists the genres the featured row does not, so no genre is
 * missing a path and none appears twice. The sort switch is a sibling landmark,
 * not a nested one: it re-orders the page the genre nav chose, and a `<nav>`
 * inside a `<nav>` would file it under the genre menu.
 */
export function GenreFilter({
  filter,
  genre,
  sort,
}: {
  filter: BrowseFilter;
  genre: GenreDef | null;
  sort: GenreSort;
}) {
  const others = GENRES.filter((candidate) => !FEATURED_GENRES.includes(candidate.slug));

  return (
    <>
      <nav aria-label="Filter by genre" className="mt-3 sm:mt-4">
        <ul role="list" className="flex flex-wrap items-center gap-2">
          <li>
            <GenreChip
              href={filterHref({ path: "/browse", filter })}
              active={genre === null}
              label="All genres"
            />
          </li>
          {FEATURED_GENRES.map((slug) => {
            const definition = genreBySlug(slug);
            if (!definition) return null;
            return (
              <li key={slug}>
                <GenreChip
                  href={filterHref({ path: "/browse", filter, genre: slug, sort })}
                  active={genre?.slug === slug}
                  label={definition.label}
                />
              </li>
            );
          })}
        </ul>

        <details className="mt-3 text-sm">
          <summary className="cursor-pointer rounded text-muted hover:text-foreground">
            More genres
          </summary>
          <ul role="list" className="mt-2 flex flex-wrap gap-x-3 gap-y-2">
            {others.map((definition) => (
              <li key={definition.slug}>
                <Link
                  href={filterHref({
                    path: "/browse",
                    filter,
                    genre: definition.slug,
                    sort,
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

      {genre ? <GenreSortFilter filter={filter} genre={genre} sort={sort} /> : null}
    </>
  );
}

/** Popular or Upcoming, for the genre that is currently selected. */
function GenreSortFilter({
  filter,
  genre,
  sort,
}: {
  filter: BrowseFilter;
  genre: GenreDef;
  sort: GenreSort;
}) {
  const options: ReadonlyArray<{ value: GenreSort; label: string }> = [
    { value: "popular", label: "Popular" },
    { value: "upcoming", label: "Upcoming" },
  ];

  return (
    <nav aria-label="Sort genre lists" className="mt-4">
      <ul role="list" className="flex flex-wrap items-center gap-2">
        {options.map((option) => {
          const active = option.value === sort;
          return (
            <li key={option.value}>
              <Link
                href={filterHref({
                  path: "/browse",
                  filter,
                  genre: genre.slug,
                  sort: option.value,
                })}
                aria-current={active ? "true" : undefined}
                className={chipClass(active)}
              >
                {option.label}
              </Link>
            </li>
          );
        })}
      </ul>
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