import type { BrowseSection } from "@/server/metadata";
import { PosterRail } from "./poster-rail";

/**
 * The rails block, as both `/` and `/browse` draw it.
 *
 * One component for two pages because they show the same three lists and the
 * only difference is which rows the filter resolved to — and because the
 * eager-loading rule belongs to the block, not to a page: the first rail is the
 * one that is above the fold.
 */
export function PosterRails({ sections }: { sections: BrowseSection[] }) {
  return (
    <div className="mt-10 sm:mt-12">
      {sections.map((section, index) => (
        <PosterRail key={section.id} section={section} priority={index === 0} />
      ))}
    </div>
  );
}