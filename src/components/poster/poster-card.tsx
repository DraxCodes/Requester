import { posterUrl } from "@/lib/poster";
import type { ShelfTitle } from "@/server/metadata";

/**
 * One title on the wall.
 *
 * The box is sized by `aspect-[2/3]` before any bytes arrive, and both images
 * fill it absolutely, so the grid is complete at first paint and nothing moves
 * when the posters land. The w92 image sits behind a blur as the placeholder;
 * the full poster paints over it when decoded. No client JavaScript is involved.
 */
export function PosterCard({ title, priority = false }: { title: ShelfTitle; priority?: boolean }) {
  const full = posterUrl(title.posterPath, "w342");
  const retina = posterUrl(title.posterPath, "w500");
  const blur = posterUrl(title.posterPath, "w92");
  const kind = title.mediaType === "tv" ? "Series" : "Film";

  return (
    <li className="min-w-0">
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-[var(--radius)] border border-border bg-elevated">
        {blur ? (
          <img
            src={blur}
            alt=""
            aria-hidden="true"
            loading={priority ? "eager" : "lazy"}
            decoding="async"
            className="absolute inset-0 h-full w-full scale-110 object-cover blur-xl"
          />
        ) : null}

        {full ? (
          <img
            src={full}
            srcSet={retina ? `${full} 1x, ${retina} 2x` : undefined}
            alt={`${title.title}${title.year ? ` (${title.year})` : ""} poster`}
            loading={priority ? "eager" : "lazy"}
            decoding="async"
            fetchPriority={priority ? "high" : "auto"}
            data-poster-image=""
            className="relative h-full w-full object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="absolute inset-0 flex items-end p-3 text-4xl font-semibold text-muted/40"
          >
            {title.title.slice(0, 1)}
          </span>
        )}
      </div>

      <h2 className="mt-2 line-clamp-2 text-sm font-medium leading-snug text-foreground">{title.title}</h2>
      <p className="mt-0.5 text-xs text-muted">
        {title.year ?? "—"} · {kind}
      </p>
    </li>
  );
}