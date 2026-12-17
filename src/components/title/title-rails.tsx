import type { ArrPresenceMap, AvailabilityMap } from "@/lib/library";
import type { TitleRail } from "@/server/metadata";
import { PosterRail } from "@/components/poster/poster-rail";

/**
 * The title page's discovery rails: similar titles, the lead's filmography and
 * the director's (or creator's) other work.
 *
 * Three rails rather than a selector, so all three are visible without a
 * client island and each goes stale on its own row. The wrapper is the feature's
 * one landmark: a title with nothing to recommend renders nothing at all, and
 * its heading does not become an empty promise beside the page's subject.
 */
export function TitleRails({
  rails,
  availability,
  arrPresence,
}: {
  rails: TitleRail[];
  availability?: AvailabilityMap;
  arrPresence?: ArrPresenceMap;
}) {
  // Deduplicate across sibling rails in draw order so the same poster never
  // repeats if a caller passes raw rails directly.
  const seen = new Set<string>();
  const deduped: TitleRail[] = [];
  for (const rail of rails) {
    const titles = rail.titles.filter((candidate) => {
      const key = `${candidate.mediaType}:${candidate.tmdbId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (titles.length > 0) deduped.push({ ...rail, titles });
  }

  if (deduped.length === 0) return null;

  return (
    <div data-title-rails="" className="mt-12 sm:mt-14">
      {deduped.map((rail) => (
        <PosterRail
          key={rail.id}
          section={rail}
          availability={availability}
          arrPresence={arrPresence}
        />
      ))}
    </div>
  );
}