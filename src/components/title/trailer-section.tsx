import type { Trailer } from "@/server/metadata";

/**
 * The trailer, as a native disclosure.
 *
 * One `<details>` per playable video, never a modal: the control lives in the
 * page's flow, the summary is a real button to a keyboard, and closing it puts
 * the page back the way it was. With more than one video the summaries are
 * TMDB's own names, and a shared `name` makes the browser close the other one
 * when a new one opens — one player visible at a time without a client island.
 * Browsers without `details name` support keep both open; the attribute is an
 * enhancement, not the security boundary.
 *
 * `loading="lazy"` is what keeps the player off the network until the disclosure
 * is opened. The element is in the markup (no JavaScript is allowed to add it
 * later), but a closed `<details>` gives it no layout box, so the lazy iframe is
 * not fetched. The capture asserts the absence of the request, which is the
 * claim this shape can actually keep.
 *
 * The YouTube id was validated at the seam: only eleven characters from
 * `[A-Za-z0-9_-]` reach this string, so it is interpolated into the fixed embed
 * path directly.
 */
export function TrailerSection({ trailers }: { trailers: Trailer[] }) {
  if (trailers.length === 0) return null;

  const single = trailers.length === 1;

  return (
    <section
      data-trailer-section=""
      aria-labelledby={single ? undefined : "trailers"}
      className="mt-10 sm:mt-12"
    >
      {single ? null : (
        <h2 id="trailers" className="text-lg font-semibold tracking-[-0.01em] text-foreground sm:text-xl">
          Trailers
        </h2>
      )}

      <div className={single ? "" : "mt-4 space-y-3 sm:mt-5"}>
        {trailers.map((video) => (
          <TrailerDisclosure
            key={video.key}
            video={video}
            label={single ? "Watch the trailer" : video.name}
            // A lone disclosure has no group to belong to; the `name` attribute
            // is only meaningful when there is another player to close.
            group={single ? undefined : "trailer"}
          />
        ))}
      </div>
    </section>
  );
}

function TrailerDisclosure({
  video,
  label,
  group,
}: {
  video: Trailer;
  label: string;
  group: string | undefined;
}) {
  return (
    <details
      name={group}
      data-trailer={video.key}
      className="group rounded-[var(--radius)] border border-border bg-surface"
    >
      <summary
        aria-label={label}
        className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-[var(--radius)] px-4 py-3 text-sm font-medium text-foreground hover:bg-elevated group-open:rounded-b-none [&::-webkit-details-marker]:hidden"
      >
        <span data-trailer-label="">{label}</span>
        <span
          aria-hidden="true"
          className="shrink-0 text-muted transition-transform group-open:rotate-180"
        >
          ▾
        </span>
      </summary>

      <div className="rounded-b-[var(--radius)] border-t border-border p-3">
        <div className="relative aspect-video overflow-hidden rounded-[calc(var(--radius)-0.25rem)] bg-black">
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${video.key}`}
            title={label}
            loading="lazy"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            data-trailer-iframe=""
            className="absolute inset-0 h-full w-full"
          />
        </div>
      </div>
    </details>
  );
}