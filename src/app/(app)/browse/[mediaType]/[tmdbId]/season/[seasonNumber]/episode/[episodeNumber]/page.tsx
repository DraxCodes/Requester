import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { posterUrl } from "@/lib/poster";
import { formatAirDate, formatRuntime, formatSeasonName } from "@/lib/format";
import { toEpisodeNumber, toMediaType, toSeasonNumber, toTmdbId } from "@/lib/media-route";
import { INTEGRATIONS_HINT } from "@/lib/request-copy";
import { RetryButton } from "@/components/ui/retry-button";
import { getSessionUser } from "@/server/auth/session";
import { seasonAvailability } from "@/server/library";
import { getSeason, getTitleDetail } from "@/server/metadata";

export const dynamic = "force-dynamic";

/**
 * One episode.
 *
 * The page is rendered from the season payload the season route already caches,
 * so a warm season costs **zero** extra TMDB calls and a cold deep link costs
 * the season route's one. `generateMetadata` and the render share the memos or
 * every visit would pay twice.
 *
 * The route is checked in three steps before anything is fetched: the media
 * type, membership in the cached title's season list, then membership in the
 * cached season's episode list. A typed URL cannot mint a fetch for an episode
 * the app has no evidence exists.
 */
const detailFor = cache((mediaType: "movie" | "tv", tmdbId: number) => getTitleDetail({ mediaType, tmdbId }));
const seasonFor = cache((tmdbId: number, seasonNumber: number) => getSeason({ tmdbId, seasonNumber }));

type Params = {
  mediaType: string;
  tmdbId: string;
  seasonNumber: string;
  episodeNumber: string;
};

export async function generateMetadata({ params }: { params: Promise<Params> }) {
  const { mediaType: rawType, tmdbId: rawId, seasonNumber: rawSeason, episodeNumber: rawEpisode } =
    await params;
  const mediaType = toMediaType(rawType);
  const tmdbId = toTmdbId(rawId);
  const seasonNumber = toSeasonNumber(rawSeason);
  const episodeNumber = toEpisodeNumber(rawEpisode);
  if (!mediaType || mediaType !== "tv" || tmdbId === null || seasonNumber === null || episodeNumber === null) {
    return { title: "Browse — Requester" };
  }

  const { title } = await detailFor(mediaType, tmdbId);
  if (!title) return { title: "Browse — Requester" };

  // The metadata pass runs before the page body, so the membership check has to
  // be here too: an episode URL under a season the title does not list must not
  // mint a season fetch on its way to a 404.
  const listed = (title.seasons ?? []).find((season) => season.number === seasonNumber);
  if (!listed) return { title: "Browse — Requester" };

  const { season } = await seasonFor(tmdbId, seasonNumber);
  const episode = season?.episodes.find((entry) => entry.number === episodeNumber);
  if (!episode) return { title: "Browse — Requester" };

  return { title: `${episode.name} — ${title.title} — Requester` };
}

export default async function EpisodePage({ params }: { params: Promise<Params> }) {
  const { mediaType: rawType, tmdbId: rawId, seasonNumber: rawSeason, episodeNumber: rawEpisode } =
    await params;
  const mediaType = toMediaType(rawType);
  const tmdbId = toTmdbId(rawId);
  const seasonNumber = toSeasonNumber(rawSeason);
  const episodeNumber = toEpisodeNumber(rawEpisode);
  if (!mediaType || mediaType !== "tv" || tmdbId === null || seasonNumber === null || episodeNumber === null) {
    notFound();
  }

  const { title, state: titleState } = await detailFor(mediaType, tmdbId);
  if (titleState === "notfound") notFound();

  if (!title || title.seasons === undefined) {
    const unconfigured = titleState === "unconfigured";
    const current = await getSessionUser();
    const isAdmin = current?.role === "admin";

    return (
      <EpisodeShell
        tmdbId={tmdbId}
        seriesTitle={title?.title ?? null}
        seasonNumber={seasonNumber}
        seasonName={formatSeasonName(seasonNumber)}
      >
        <div
          data-episode-error=""
          className="mt-8 rounded-[var(--radius)] border border-dashed border-border p-5"
        >
          <p className="text-sm text-foreground">
            {unconfigured ? "TMDB isn’t connected." : "We couldn’t load this episode."}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {unconfigured
              ? isAdmin
                ? INTEGRATIONS_HINT
                : "Ask your admin to connect TMDB in Integrations."
              : "TMDB didn’t answer. Try again in a moment."}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            {unconfigured ? null : <RetryButton />}
            {unconfigured && isAdmin ? (
              <Link
                href="/settings/integrations"
                className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
              >
                Open integrations
              </Link>
            ) : null}
          </div>
        </div>
      </EpisodeShell>
    );
  }

  const listed = title.seasons.find((season) => season.number === seasonNumber);
  if (!listed) notFound();

  const { season, state: seasonState } = await seasonFor(tmdbId, seasonNumber);
  if (!season) {
    // The same two states as the season page, with the same way out: a sentence
    // that names the failure, and an action that can actually change it.
    const unconfigured = seasonState === "unconfigured";
    const current = await getSessionUser();
    const isAdmin = current?.role === "admin";

    return (
      <EpisodeShell
        tmdbId={tmdbId}
        seriesTitle={title.title}
        seasonNumber={seasonNumber}
        seasonName={listed.name}
      >
        <div
          data-episode-error=""
          className="mt-8 rounded-[var(--radius)] border border-dashed border-border p-5"
        >
          <p className="text-sm text-foreground">
            {unconfigured ? "TMDB isn’t connected." : "We couldn’t load this episode."}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {unconfigured
              ? isAdmin
                ? INTEGRATIONS_HINT
                : "Ask your admin to connect TMDB in Integrations."
              : "TMDB didn’t answer. Try again in a moment."}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            {unconfigured ? null : <RetryButton />}
            {unconfigured && isAdmin ? (
              <Link
                href="/settings/integrations"
                className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
              >
                Open integrations
              </Link>
            ) : null}
          </div>
        </div>
      </EpisodeShell>
    );
  }

  const index = season.episodes.findIndex((entry) => entry.number === episodeNumber);
  if (index === -1) notFound();

  const episode = season.episodes[index];
  if (!episode) notFound();
  const previous = index > 0 ? season.episodes[index - 1] : null;
  const next = index < season.episodes.length - 1 ? season.episodes[index + 1] : null;
  const banner = posterUrl(episode.stillPath, "w780");
  const meta = [
    `S${seasonNumber}E${episode.number}`,
    episode.airDate ? formatAirDate(episode.airDate) : null,
    episode.runtimeMinutes ? formatRuntime(episode.runtimeMinutes) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");

  const availability = seasonAvailability(tmdbId, seasonNumber);
  const episodeStatus = availability.indexed
    ? availability.owned.has(episode.number)
      ? "on-plex"
      : "not-in-library"
    : null;

  return (
    <EpisodeShell
      tmdbId={tmdbId}
      seriesTitle={title.title}
      seasonNumber={seasonNumber}
      seasonName={season.name}
    >
      <article className="mt-6 sm:mt-8">
        <div className="relative aspect-video w-full overflow-hidden rounded-[var(--radius)] border border-border bg-elevated">
          {banner ? (
            <img
              src={banner}
              alt={`Still from ${episode.name}`}
              loading="eager"
              fetchPriority="high"
              data-episode-banner=""
              className="h-full w-full object-cover"
            />
          ) : (
            <span
              aria-hidden="true"
              className="absolute inset-0 flex items-center justify-center text-2xl font-semibold tracking-tight text-muted"
            >
              S{seasonNumber}E{episode.number}
            </span>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p data-episode-meta="" className="text-xs text-muted">
            {meta}
          </p>
          {episodeStatus ? (
            <span
              data-episode-status={episodeStatus}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-elevated px-2.5 py-0.5 text-[11px] font-medium leading-4 text-foreground"
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  episodeStatus === "on-plex" ? "bg-[#e5a00d]" : "bg-muted"
                }`}
              />
              {episodeStatus === "on-plex" ? "On Plex" : "Not in library"}
            </span>
          ) : null}
        </div>
        <h1 className="mt-2 text-balance text-[1.75rem] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[2.25rem]">
          {episode.name}
        </h1>
        <p
          data-episode-overview=""
          className="mt-4 max-w-[56ch] text-base leading-relaxed text-foreground/90"
        >
          {episode.overview ?? "Synopsis not available."}
        </p>
      </article>

      {previous || next ? (
        <nav aria-label="Episodes" className="mt-10 flex flex-wrap items-start justify-between gap-4 border-t border-border pt-5">
          {previous ? (
            <Link
              href={`/browse/tv/${tmdbId}/season/${seasonNumber}/episode/${previous.number}`}
              data-episode-prev=""
              className="group max-w-[45%] rounded text-muted hover:text-foreground"
            >
              <span className="block text-[10px] uppercase tracking-[0.12em] text-muted">Previous</span>
              <span className="block truncate text-sm">
                <span aria-hidden="true">←</span> {previous.name}
              </span>
            </Link>
          ) : (
            <span />
          )}
          {next ? (
            <Link
              href={`/browse/tv/${tmdbId}/season/${seasonNumber}/episode/${next.number}`}
              data-episode-next=""
              className="group ml-auto max-w-[45%] rounded text-right text-muted hover:text-foreground"
            >
              <span className="block text-[10px] uppercase tracking-[0.12em] text-muted">Next</span>
              <span className="block truncate text-sm">
                {next.name} <span aria-hidden="true">→</span>
              </span>
            </Link>
          ) : null}
        </nav>
      ) : null}

      {seasonState === "stale" ? (
        <p className="mt-8 text-sm text-muted">
          Showing what we saved earlier — TMDB didn’t answer just now.{" "}
          <RetryButton variant="inline" />
        </p>
      ) : null}
    </EpisodeShell>
  );
}

function EpisodeShell({
  tmdbId,
  seriesTitle,
  seasonNumber,
  seasonName,
  children,
}: {
  tmdbId: number;
  seriesTitle?: string | null;
  seasonNumber: number;
  seasonName: string;
  children: React.ReactNode;
}) {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12">
      {seriesTitle ? (
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
          <Link href={`/browse/tv/${tmdbId}`} className="rounded hover:text-foreground">
            {seriesTitle}
          </Link>
          <span aria-hidden="true">/</span>
          <Link
            href={`/browse/tv/${tmdbId}/season/${seasonNumber}`}
            data-episode-back=""
            className="rounded hover:text-foreground"
          >
            {seasonName}
          </Link>
        </nav>
      ) : (
        <Link
          href={`/browse/tv/${tmdbId}/season/${seasonNumber}`}
          data-episode-back=""
          className="inline-flex items-center gap-1.5 rounded text-sm text-muted hover:text-foreground"
        >
          <span aria-hidden="true">←</span> {seasonName}
        </Link>
      )}
      {children}
    </main>
  );
}