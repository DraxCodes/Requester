import { availabilityLabel, type LibrarySource } from "@/lib/library";

/**
 * The "you already have this" pill, drawn over a poster.
 *
 * It sits inside the card's one link and is not a second focus stop: the word
 * is decoration on a destination, and the card's accessible name already says
 * `on Plex` for a screen reader. Text, not colour alone, because the dot is the
 * only coloured part and a person who cannot see it still reads the tag.
 *
 * One source is named; two would not fit at 375, so the poster says
 * "Available" and the accessible name keeps both sources.
 */
export function AvailabilityTag({ sources }: { sources: LibrarySource[] }) {
  const label = availabilityLabel(sources);
  if (!label) return null;

  return (
    <span
      data-availability={sources.join("+")}
      className="absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-full border border-border bg-background/90 px-2 py-0.5 text-[10px] font-medium leading-4 text-foreground shadow-sm backdrop-blur-sm"
    >
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#e5a00d]" />
      {label}
    </span>
  );
}