import type { ArrPresenceMap, AvailabilityMap } from "@/lib/library";
import { PosterRail, type RailSection } from "./poster-rail";

/**
 * The rails block, as both `/` and `/browse` draw it.
 *
 * One component for two pages because they show the same lists and the only
 * difference is which rows the filter resolved to — and because the
 * eager-loading rule belongs to the block, not to a page: the first rail is the
 * one that is above the fold. `availability` is computed once by the page and
 * shared by every rail.
 *
 * `paired` is for the fuller genre and seasonal pages: the lead rail spans the
 * width, then the remaining rails sit in two columns from 768px up, so a page
 * with six rails spends its width on posters instead of repeating one column of
 * half-empty rows. Below 768px it is the same single column. Home and the
 * default browse page keep the single column.
 *
 * The list is `RailSection[]` rather than `BrowseSection[]` so the shelf can
 * put its own "Just added" row at the top: that row comes from a media server,
 * not from TMDB, and only the shape is shared.
 */
export function PosterRails({
  sections,
  availability,
  arrPresence,
  paired = false,
}: {
  sections: RailSection[];
  availability?: AvailabilityMap;
  arrPresence?: ArrPresenceMap;
  paired?: boolean;
}) {
  if (!paired || sections.length < 2) {
    return (
      <div className="mt-10 sm:mt-12">
        {sections.map((section, index) => (
          <PosterRail
            key={section.id}
            section={section}
            priority={index === 0}
            availability={availability}
            arrPresence={arrPresence}
          />
        ))}
      </div>
    );
  }

  // Even counts (e.g. 4 or 6 paired Films/Series rails) pair directly in two
  // columns without shifting pairs off-by-1 or stranding an orphan at the end.
  // Odd counts lead with one full-width rail, leaving an even set below it.
  const hasLead = sections.length % 2 === 1;
  const lead = hasLead ? sections[0] : null;
  const gridSections = hasLead ? sections.slice(1) : sections;

  return (
    <div className="mt-10 sm:mt-12">
      {lead ? (
        <PosterRail
          section={lead}
          priority
          availability={availability}
          arrPresence={arrPresence}
        />
      ) : null}
      <div
        className={
          lead
            ? "mt-10 grid grid-cols-1 gap-x-8 gap-y-10 sm:mt-12 lg:grid-cols-2 lg:gap-y-12"
            : "grid grid-cols-1 gap-x-8 gap-y-10 lg:grid-cols-2 lg:gap-y-12"
        }
      >
        {gridSections.map((section, index) => {
          const trailingOdd =
            gridSections.length % 2 === 1 && index === gridSections.length - 1;
          return (
            <PosterRail
              key={section.id}
              section={section}
              priority={!lead && index < 2}
              className={trailingOdd ? "mt-0 lg:col-span-2" : "mt-0"}
              availability={availability}
              arrPresence={arrPresence}
            />
          );
        })}
      </div>
    </div>
  );
}
