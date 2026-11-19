import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatAirDate, formatEpisodeCount, formatRuntime, formatSeasonName, todayIso } from "@/lib/format";
import { toMediaType, toSeasonNumber, toTmdbId } from "@/lib/media-route";
import { cn } from "@/lib/utils";
import { getSessionUser } from "@/server/auth/session";
import { getSeason, getTitleDetail, type Episode } from "@/server/metadata";

export const dynamic = "force-dynamic";

/** Per-request memo, as the title page does: metadata and the render agree. */
const detailFor = cache((mediaType: "movie" | "tv", tmdbId: number) => getTitleDetail({ mediaType, tmdbId }));

export async function generateMetadata({
  params,
}: {
  params: Promise<{ mediaType: string; tmdbId: string; seasonNumber: string }>;
}) {
  const { seasonNumber: rawSeason } = await params;
  const seasonNumber = toSeasonNumber(rawSeason);
  return { title: `${seasonNumber === null ? "Season" : formatSeasonName(seasonNumber)} — Requester` };
}

/**
 * One season of one series.
 *
 * A page rather than an accordion: episodes are one TMDB call per season, and
 * a title page that opened every season at once would be a render bounded by
 * how long the show has run. The season list on the title page is free (TMDB
 * sends it inside the detail payload); this route is where the expensive half
 * lives, and it is only ever reached on purpose.
 *
 * The season number is checked twice before any fetch: the shape here, and
 * membership in the cached title's own season list below. A URL cannot mint
 * cache rows or upstream calls for a season the app has no evidence exists.
 */
export default async function SeasonPage({
  params,
}: {
  params: Promise<{ mediaType: string; tmdbId: string; seasonNumber: string }>;
}) {
  const { mediaType: rawType, tmdbId: rawId, seasonNumber: rawSeason } = await params;
  const mediaType = toMediaType(rawType);
  const tmdbId = toTmdbId(rawId);
  const seasonNumber = toSeasonNumber(rawSeason);
  if (!mediaType || tmdbId === null || seasonNumber === null) notFound();
  // A film has no seasons. Refuse it before the metadata seam is touched, or a
  // typed `/browse/movie/{id}/season/1` URL would pay a detail fetch and write
  // a title row for a page that 404s a line later.
  if (mediaType !== "tv") notFound();

  const { title, state: titleState } = await detailFor(mediaType, tmdbId);
  if (!title || titleState === "notfound") notFound();

  const seasons = title.seasons ?? [];
  const listed = seasons.find((season) => season.number === seasonNumber);
  if (!listed) notFound();

  const { season, state } = await getSeason({ tmdbId, seasonNumber });

  if (!season) {
    // A missing key is not a TMDB failure: saying "didn't answer" over copy that
    // asks for a retry would send a person to a button that cannot succeed.
    const unconfigured = state === "unconfigured";
    const current = await getSessionUser();
    const isAdmin = current?.role === "admin";

    return (
      <SeasonShell tmdbId={tmdbId} seriesTitle={title.title}>
        <div data-season-error="" className="mt-8 rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">
            {unconfigured ? "TMDB isn’t connected." : "We couldn’t load this season."}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {unconfigured
              ? isAdmin
                ? "A key in Settings is all it takes."
                : "Ask your admin to connect TMDB in Settings."
              : "TMDB didn’t answer. Try again in a moment."}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            {unconfigured ? null : (
              <Link
                href={`/browse/tv/${tmdbId}/season/${seasonNumber}`}
                className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
              >
                Try again
              </Link>
            )}
            {unconfigured && isAdmin ? (
              <Link
                href="/settings"
                className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
              >
                Open settings
              </Link>
            ) : null}
          </div>
        </div>
      </SeasonShell>
    );
  }

  const episodes = season.episodes;
  const today = todayIso();

  return (
    <SeasonShell tmdbId={tmdbId} seriesTitle={title.title}>
      <header className="mt-6 sm:mt-8">
        <h1 className="text-balance text-[1.75rem] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[2.25rem]">
          {season.name}
        </h1>
        <p data-season-meta="" className="mt-2 text-sm text-muted">
          {formatEpisodeCount(episodes.length, listed.airYear)}
        </p>
      </header>

      {season.overview ? (
        <p data-season-overview="" className="mt-5 max-w-[62ch] text-base leading-relaxed text-foreground/90">{season.overview}</p>
      ) : null}

      {episodes.length === 0 ? (
        <p data-season-empty="" className="mt-8 text-sm text-muted">
          TMDB lists no episodes for this season yet.
        </p>
      ) : (
        <ol role="list" data-episode-list="" className="mt-8 border-t border-border sm:mt-10">
          {episodes.map((episode) => (
            <EpisodeRow key={`${episode.number}`} episode={episode} today={today} />
          ))}
        </ol>
      )}

      {state === "stale" ? (
        <p className="mt-8 text-sm text-muted">
          Showing what we saved earlier — TMDB didn’t answer just now.
        </p>
      ) : null}
    </SeasonShell>
  );
}

function SeasonShell({
  tmdbId,
  seriesTitle,
  children,
}: {
  tmdbId: number;
  seriesTitle: string;
  children: React.ReactNode;
}) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12">
      {/* The back link names the series rather than saying "Back": after a
          navigation, the destination is the useful half of the word. */}
      <Link
        href={`/browse/tv/${tmdbId}`}
        data-season-back=""
        className="inline-flex items-center gap-1.5 rounded text-sm text-muted hover:text-foreground"
      >
        <span aria-hidden="true">←</span> {seriesTitle}
      </Link>
      {children}
    </main>
  );
}

/**
 * One episode, as a row.
 *
 * Number, title, date, runtime — no synopsis: twenty clamped overviews bury the
 * dates the season is scanned for, and the season's own synopsis above the list
 * carries the context. An unaired episode keeps its date and is muted, because
 * hiding it would make a show that is mid-season look finished.
 */
function EpisodeRow({ episode, today }: { episode: Episode; today: string }) {
  const unaired = episode.airDate !== null && episode.airDate > today;
  const meta = [episode.airDate ? formatAirDate(episode.airDate) : null, episode.runtimeMinutes ? formatRuntime(episode.runtimeMinutes) : null]
    .filter((part): part is string => part !== null)
    .join(" · ");

  return (
    <li
      data-episode={episode.number}
      data-episode-unaired={unaired ? "" : undefined}
      className="border-b border-border"
    >
      <div className="flex items-baseline gap-4 px-1 py-3 sm:grid sm:grid-cols-[3rem_1fr_auto] sm:gap-6">
        <span className="w-6 shrink-0 text-right text-sm tabular-nums text-muted sm:w-auto">{episode.number}</span>
        <div className="min-w-0">
          <p className={cn("text-sm font-medium", unaired ? "text-muted" : "text-foreground")}>{episode.name}</p>
          <p className="mt-0.5 text-xs text-muted sm:hidden">{meta || "No date yet"}</p>
        </div>
        <span className="hidden shrink-0 text-xs text-muted sm:block sm:text-right">{meta || "No date yet"}</span>
      </div>
    </li>
  );
}