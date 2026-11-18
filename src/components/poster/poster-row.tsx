import type { BrowseRow } from "@/server/metadata";
import { PosterWall } from "./poster-wall";

/**
 * One discovery row: a heading and a wall.
 *
 * The heading is labelled, not "See all"-linked: there is nowhere further to go
 * yet, and a link that lands on the same page is worse than a heading.
 *
 * An empty row keeps its heading and says why it is empty. Dropping the section
 * would reflow the page as data arrives and read as a missing feature; a stale
 * row says it is the copy we saved, the same honesty the shelf uses.
 */
export function PosterRow({ row, priority = false }: { row: BrowseRow; priority?: boolean }) {
  const note =
    row.titles.length === 0
      ? row.state === "unconfigured"
        ? "Connect TMDB in Settings to fill this row."
        : // The page below the rows already carries the one retry control. A
          // second "try again" in prose beside it asked the same question twice.
          "TMDB didn’t answer just now."
      : row.state === "stale"
        ? "Saved earlier — TMDB didn’t answer just now."
        : null;

  return (
    <section aria-labelledby={`row-${row.id}`} className="mt-12 first:mt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2
          id={`row-${row.id}`}
          className="text-lg font-semibold tracking-[-0.01em] text-foreground sm:text-xl"
        >
          {row.label}
        </h2>
      </div>

      {note ? <p className="mt-2 text-sm text-muted">{note}</p> : null}

      {row.titles.length > 0 ? (
        <div className="mt-4 sm:mt-5">
          <PosterWall titles={row.titles} priority={priority} />
        </div>
      ) : null}
    </section>
  );
}