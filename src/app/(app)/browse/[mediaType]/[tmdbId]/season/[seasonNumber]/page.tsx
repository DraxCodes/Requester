import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { posterUrl } from "@/lib/poster";
import {
  episodeAvailability,
  episodeAvailabilityLabel,
  librarySourceLabel,
  seasonSummaryLine,
  type EpisodeAvailability,
} from "@/lib/library";
import { formatAirDate, formatEpisodeCount, formatRuntime, formatSeasonName, synopsisExcerpt, todayIso } from "@/lib/format";
import { toMediaType, toSeasonNumber, toTmdbId } from "@/lib/media-route";
import { INTEGRATIONS_HINT, seasonNoticeLine } from "@/lib/request-copy";
import { cn } from "@/lib/utils";
import { RequestControl } from "@/components/request/request-control";
import { RetryButton } from "@/components/ui/retry-button";
import { getSessionUser } from "@/server/auth/session";
import { getRequestState, toView } from "@/server/requests";
import { getSeason, getTitleDetail, type Episode } from "@/server/metadata";
import { seasonAvailability } from "@/server/library";

export const dynamic = "force-dynamic";

/** Per-request memo, as the title page does: metadata and the render agree. */
const detailFor = cache((mediaType: "movie" | "tv", tmdbId: number) => getTitleDetail({ mediaType, tmdbId }));

export async function generateMetadata({
  params,
}: {
  params: Promise<{ mediaType: string; tmdbId: string; seasonNumber: string }>;
}) {
  const { mediaType: rawType, tmdbId: rawId, seasonNumber: rawSeason } = await params;
  const mediaType = toMediaType(rawType);
  const tmdbId = toTmdbId(rawId);
  const seasonNumber = toSeasonNumber(rawSeason);
  if (mediaType !== "tv" || tmdbId === null || seasonNumber === null) {
    return { title: `${seasonNumber === null ? "Season" : formatSeasonName(seasonNumber)} — Requester` };
  }

  const { title } = await detailFor(mediaType, tmdbId);
  if (!title) return { title: `${formatSeasonName(seasonNumber)} — Requester` };

  const listed = title.seasons?.find((season) => season.number === seasonNumber);
  const seasonName = listed?.name ?? formatSeasonName(seasonNumber);
  return { title: `${seasonName} — ${title.title} — Requester` };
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
  if (titleState === "notfound") notFound();

  if (!title || title.seasons === undefined) {
    // Outage, missing key, or a list-only stale cache without season metadata:
    // render an honest recovery card instead of pretending the season does not exist.
    const unconfigured = titleState === "unconfigured";
    const current = await getSessionUser();
    const isAdmin = current?.role === "admin";

    return (
      <SeasonShell tmdbId={tmdbId} seriesTitle={title?.title ?? "Series"}>
        <div data-season-error="" className="mt-8 rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">
            {unconfigured ? "TMDB isn’t connected." : "We couldn’t load this season."}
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
      </SeasonShell>
    );
  }

  const listed = title.seasons.find((season) => season.number === seasonNumber);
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
      </SeasonShell>
    );
  }

  const episodes = season.episodes;
  const today = todayIso();

  // The season's own ask: Sonarr monitors per season, so "season 3" is a real
  // request and not a slice of the series one. Read from SQLite; no socket.
  const current = await getSessionUser();
  const isAdmin = current?.role === "admin";
  const requestState = toView(getRequestState("tv", tmdbId, { actor: current, seasons: [seasonNumber] }));
  const backdrop = posterUrl(title.backdropPath, "w1280");

  // One SQLite read for the season. Nothing here opens a socket: the index was
  // filled by the last sync, and a page render never waits on Plex.
  const availability = seasonAvailability(tmdbId, seasonNumber);
  const statuses = new Map<number, EpisodeAvailability>();
  const counts = { owned: 0, missing: 0, upcoming: 0 };
  if (availability.indexed) {
    for (const episode of episodes) {
      const status = episodeAvailability(availability.owned, episode, today);
      statuses.set(episode.number, status);
      if (status === "on-plex") counts.owned += 1;
      else if (status === "missing") counts.missing += 1;
      else counts.upcoming += 1;
    }
  }
  const sourceLabel =
    requestState.sources.length === 1 ? librarySourceLabel(requestState.sources[0]!) : "Plex";
  const summary = availability.indexed
    ? seasonSummaryLine(counts, episodes.length, sourceLabel)
    : null;

  return (
    <SeasonShell tmdbId={tmdbId} seriesTitle={title.title}>
      {/* The season's own cover, over the series backdrop: TMDB issues no
          per-season backdrop, so the show's art is the honest background and
          the season poster is the thing that identifies the page. */}
      <header
        data-season-hero=""
        className="relative mt-6 overflow-hidden rounded-[var(--radius)] border border-border sm:mt-8"
      >
        {backdrop ? (
          <img
            src={backdrop}
            alt=""
            aria-hidden="true"
            loading="eager"
            fetchPriority="high"
            className="absolute inset-0 h-full w-full object-cover opacity-25"
          />
        ) : null}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-background via-background/85 to-background/40"
        />

        <div className="relative flex items-end gap-4 p-4 sm:gap-6 sm:p-6">
          <div className="w-24 shrink-0 sm:w-36">
            <div className="relative aspect-[2/3] overflow-hidden rounded-[calc(var(--radius)-0.25rem)] border border-border bg-elevated">
              {(() => {
                const full = posterUrl(season.posterPath, "w342");
                const retina = posterUrl(season.posterPath, "w500");
                return full ? (
                  <img
                    src={full}
                    srcSet={retina ? `${full} 1x, ${retina} 2x` : undefined}
                    alt={`${season.name} poster`}
                    loading="eager"
                    decoding="async"
                    data-season-poster=""
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 flex items-center justify-center px-2 text-center text-xl font-semibold tracking-tight text-muted"
                  >
                    S{seasonNumber}
                  </span>
                );
              })()}
            </div>
          </div>

          <div className="min-w-0 pb-1">
            <h1 className="text-balance text-[1.75rem] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[2.25rem]">
              {season.name}
            </h1>
            <p data-season-meta="" className="mt-2 text-sm text-muted">
              {formatEpisodeCount(episodes.length, listed.airYear)}
            </p>
            {summary ? (
              <p data-season-availability="" className="mt-1 text-pretty text-sm text-muted">
                {summary}
              </p>
            ) : null}
          </div>
        </div>
      </header>

      {requestState.status === "inArr" ? (
        <p data-season-request="" className="mt-5 max-w-[58ch] text-sm leading-relaxed text-muted">
          {title.title} is already tracked in Sonarr.{" "}
          <Link
            href={`/browse/tv/${tmdbId}`}
            className="rounded text-foreground underline underline-offset-4 hover:text-accent"
          >
            Open the series
          </Link>
        </p>
      ) : requestState.status === "requested" || requestState.status === "downloading" ? (
        // Asking again cannot add a season: the row is per series and arr has
        // already answered. Say what the request actually covers instead of
        // offering a button that quietly does nothing.
        <p data-season-request="" className="mt-5 max-w-[58ch] text-sm leading-relaxed text-muted">
          {seasonNoticeLine(requestState.seasons, seasonNumber, title.title)}{" "}
          <Link
            href={`/browse/tv/${tmdbId}`}
            className="rounded text-foreground underline underline-offset-4 hover:text-accent"
          >
            Open the series
          </Link>
        </p>
      ) : (
        <RequestControl
          mediaType="tv"
          tmdbId={tmdbId}
          tvdbId={title.externalIds?.tvdbId ?? null}
          initial={requestState}
          isAdmin={isAdmin}
          seasons={[seasonNumber]}
          setupHref="/requests"
          className="mt-5"
        />
      )}

      {season.overview ? (
        <p data-season-overview="" className="mt-5 max-w-[56ch] text-base leading-relaxed text-foreground/90">{season.overview}</p>
      ) : null}

      {episodes.length === 0 ? (
        <p data-season-empty="" className="mt-8 text-sm text-muted">
          TMDB lists no episodes for this season yet.
        </p>
      ) : (
        <ol role="list" data-episode-list="" className="mt-8 border-t border-border sm:mt-10">
          {episodes.map((episode) => (
            <EpisodeRow
              key={`${episode.number}`}
              tmdbId={tmdbId}
              seasonNumber={seasonNumber}
              episode={episode}
              today={today}
              status={statuses.get(episode.number) ?? null}
              sourceLabel={sourceLabel}
            />
          ))}
        </ol>
      )}

      {state === "stale" ? (
        <p className="mt-8 text-sm text-muted">
          Showing what we saved earlier — TMDB didn’t answer just now.{" "}
          <RetryButton variant="inline" />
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
 * One episode, as a row that opens its page.
 *
 * The still gives the list its art; the date and runtime stay a scan line; a
 * two-line synopsis answers "what is this about" without a click. Where TMDB
 * has no synopsis the row says nothing — twenty grey "not available" lines
 * would read as a broken season — and the episode page carries the sentence.
 *
 * An unaired episode keeps its date and is muted, because hiding it would make
 * a show that is mid-season look finished.
 */
function EpisodeRow({
  tmdbId,
  seasonNumber,
  episode,
  today,
  status,
  sourceLabel,
}: {
  tmdbId: number;
  seasonNumber: number;
  episode: Episode;
  today: string;
  status: EpisodeAvailability | null;
  sourceLabel: string;
}) {
  const unaired = status !== "on-plex" && (episode.airDate === null || episode.airDate > today);
  const meta = [
    episode.airDate ? formatAirDate(episode.airDate) : "No date yet",
    episode.runtimeMinutes ? formatRuntime(episode.runtimeMinutes) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
  const still = posterUrl(episode.stillPath, "w300");
  const excerpt = synopsisExcerpt(episode.overview);

  return (
    <li
      data-episode={episode.number}
      data-episode-unaired={unaired ? "" : undefined}
      className="border-b border-border"
    >
      <Link
        href={`/browse/tv/${tmdbId}/season/${seasonNumber}/episode/${episode.number}`}
        data-episode-link=""
        className="group flex items-start gap-3 px-1 py-3 hover:bg-elevated sm:gap-4"
      >
        <div className="relative aspect-video w-[7rem] shrink-0 overflow-hidden rounded-[calc(var(--radius)-0.35rem)] border border-border bg-elevated sm:w-36">
          {still ? (
            <img
              src={still}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              data-episode-still=""
              className="h-full w-full object-cover"
            />
          ) : (
            <span
              aria-hidden="true"
              className="absolute inset-0 flex items-center justify-center text-xs font-medium text-muted sm:text-sm"
            >
              S{seasonNumber}E{episode.number}
            </span>
          )}
          {still ? (
            <span
              aria-hidden="true"
              className="absolute bottom-1 left-1 rounded bg-background/85 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-foreground"
            >
              E{episode.number}
            </span>
          ) : null}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className={cn("text-sm font-medium", unaired ? "text-muted" : "text-foreground")}>
              {episode.name}
            </p>
            {status ? (
              <EpisodeStatusPill status={status} airDate={episode.airDate} sourceLabel={sourceLabel} />
            ) : null}
          </div>
          <p className="mt-0.5 text-xs text-muted">{meta}</p>
          {excerpt ? (
            <p className="mt-1.5 break-words text-sm leading-relaxed text-foreground/70">
              {excerpt}
            </p>
          ) : null}
        </div>
      </Link>
    </li>
  );
}

/**
 * One episode's availability, in the poster tag's language.
 *
 * Text carries the meaning and the dot is decoration, so the row survives a
 * person who cannot see colour. It sits inside the row's one link; it is a fact
 * about the episode, not a second destination.
 */
function EpisodeStatusPill({
  status,
  airDate,
  sourceLabel,
}: {
  status: EpisodeAvailability;
  airDate: string | null;
  sourceLabel: string;
}) {
  const dot =
    status === "on-plex" ? "bg-[#e5a00d]" : status === "missing" ? "bg-danger" : "bg-muted";

  return (
    <span
      data-episode-status={status}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-background/90 px-2 py-0.5 text-[10px] font-medium leading-4 text-foreground shadow-sm"
    >
      <span aria-hidden="true" className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot)} />
      {episodeAvailabilityLabel(status, airDate, sourceLabel)}
    </span>
  );
}