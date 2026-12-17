import Link from "next/link";
import type { ArrPresenceMap, AvailabilityMap } from "@/lib/library";
import { cn } from "@/lib/utils";
import type { BrowseSection } from "@/server/metadata";
import { ScrollRail } from "@/components/ui/scroll-rail";
import { PosterCard } from "./poster-card";

/**
 * A rail's shape: a browse section, a title rail, or the shelf's own "Just
 * added" row. All three are a heading and one line of posters, which is why
 * one component draws them.
 */
export type RailSection = Pick<BrowseSection, "label" | "titles" | "state" | "href"> & {
  id: string;
};

/**
 * One discovery rail: a heading and a horizontal list of posters.
 *
 * A rail, not a wall, because the complaint was length: three walls of twelve
 * to twenty-four posters were six screens at 900, and three rails are one. The
 * list is a native scroller — no client island, no buttons — so the URL stays
 * the only state, exactly as lane 1 decided for search and paging.
 *
 * The heading is labelled, not "See all"-linked: every title is already in the
 * rail, and a link that lands on the same page is worse than a heading.
 *
 * An empty rail keeps its heading and says why it is empty. Dropping the section
 * would reflow the page as its neighbours arrive and read as a missing feature;
 * a stale rail says it is the copy we saved, the same honesty the shelf uses.
 */
export function PosterRail({
  section,
  priority = false,
  availability,
  arrPresence,
  className,
}: {
  section: RailSection;
  priority?: boolean;
  availability?: AvailabilityMap;
  arrPresence?: ArrPresenceMap;
  /** Spacing override for a rail placed inside a paired grid. */
  className?: string;
}) {
  const headingId = `rail-${section.id}`;
  const note =
    section.titles.length === 0
      ? section.state === "unconfigured"
        ? "Connect TMDB in Integrations to fill this list."
        : section.state === "fresh"
          // A fresh, empty list is an answer, not a failure: TMDB had nothing
          // this week. Borrowing the failure voice would send someone to check a
          // key that is fine.
          ? "TMDB had nothing to show in this list."
          : // The page below the rails carries the one retry control. A second
            // "try again" in prose beside it asked the same question twice.
            "TMDB didn’t answer just now."
      : section.state === "stale"
        ? "Saved earlier — TMDB didn’t answer just now."
        : null;

  return (
    <section
      data-rail-section={section.id}
      className={cn("min-w-0", className ?? "mt-10 first:mt-0 sm:mt-12")}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2
          id={headingId}
          className="text-lg font-semibold tracking-[-0.01em] text-foreground sm:text-xl"
        >
          {section.label}
        </h2>
        {section.href ? (
          <Link
            href={section.href}
            aria-label={`See all ${section.label}`}
            className="rounded text-sm font-medium text-muted underline-offset-4 hover:text-foreground hover:underline"
          >
            See all <span aria-hidden="true">→</span>
          </Link>
        ) : null}
      </div>

      {note ? <p className="mt-2 text-sm text-muted">{note}</p> : null}

      {section.titles.length > 0 ? (
        // The region is the keyboard's rail: focusable on purpose, so a keyboard
        // user can arrow-scroll without entering all twenty-four cards first.
        // The arrow buttons are a pointer affordance on top of that, added by
        // `ScrollRail`; the cards stay individually focusable either way.
        <ScrollRail
          railId={section.id}
          label={section.label}
          labelledBy={headingId}
          className="mt-4 sm:mt-5"
        >
          {/*
            `w-max` rather than a fixed width: without it the flex row would
            shrink its cards to the container instead of overflowing it. The
            card width lives here, and only here — the wall sizes the same card
            by grid, which is why `PosterCard` takes no size prop.
          */}
          <ul
            role="list"
            className="flex w-max gap-4 py-1 sm:gap-5 [&>li]:w-[8.5rem] [&>li]:snap-start sm:[&>li]:w-[10.75rem]"
          >
            {section.titles.map((title, index) => (
              <PosterCard
                key={`${title.mediaType}-${title.tmdbId}`}
                title={title}
                availability={availability}
                arrPresence={arrPresence}
                // The first rail is above the fold at every declared width; below
                // it, lazy loading is the honest default.
                priority={priority && index < 4}
              />
            ))}
          </ul>
        </ScrollRail>
      ) : null}
    </section>
  );
}