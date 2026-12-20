import { Fragment, Suspense, cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { posterUrl } from "@/lib/poster";
import { formatRuntime } from "@/lib/format";
import { genreHref } from "@/lib/browse-filter";
import { titleGenres } from "@/lib/genres";
import { librarySourceLabel } from "@/lib/library";
import { toMediaType, toTmdbId } from "@/lib/media-route";
import { INTEGRATIONS_HINT } from "@/lib/request-copy";
import { RequestControl } from "@/components/request/request-control";
import { AvailabilityTag } from "@/components/poster/availability-tag";
import { CastRail } from "@/components/title/cast-rail";
import { SeasonList } from "@/components/title/season-list";
import { TitleRails } from "@/components/title/title-rails";
import { TrailerSection } from "@/components/title/trailer-section";
import { RetryButton } from "@/components/ui/retry-button";
import { arrPresenceForTitles, ensureArrPresenceFresh } from "@/server/arr";
import { getSessionUser } from "@/server/auth/session";
import { getTitleDetail, getTitleRails, type MediaType, type ShelfTitle } from "@/server/metadata";
import { availabilityForTitles, listMediaServers, seasonOwnership } from "@/server/library";
import { getRequestState, toView } from "@/server/requests";

export const dynamic = "force-dynamic";

/**
 * One title.
 *
 * The picture is the poster, not the backdrop: a 2:3 box is the shape the wall
 * trained the eye on, and it is the only image the proxy already proves holds
 * its box. Everything else is text the person needs to decide — what it is,
 * when, how long, who is in it — and nothing that belongs to lane 2.
 *
 * The Request control sits directly under the facts line, above the tagline and
 * the overview: the decision it answers ("can I watch this?") is made from the
 * poster and the facts, and it has to be reachable before a person reads past
 * them. Everything it knows is resolved from SQLite before the first paint, so
 * the page never waits on arr.
 */
/**
 * Every media type, as a record keyed by the type rather than a list of strings.
 *
 * Both URL parsers live in `src/lib/media-route.ts` so the title page and the
 * season page cannot disagree about what a valid segment is.
 */

/** Per-request memo: `generateMetadata` and the page render the same title once. */
const detailFor = cache((mediaType: MediaType, tmdbId: number) => getTitleDetail({ mediaType, tmdbId }));

export async function generateMetadata({
  params,
}: {
  params: Promise<{ mediaType: string; tmdbId: string }>;
}) {
  const { mediaType: rawType, tmdbId: rawId } = await params;
  const mediaType = toMediaType(rawType);
  const tmdbId = toTmdbId(rawId);
  if (!mediaType || tmdbId === null) return { title: "Browse — Requester" };

  const { title } = await detailFor(mediaType, tmdbId);
  if (!title) return { title: "Browse — Requester" };
  return { title: `${title.title}${title.year ? ` (${title.year})` : ""} — Requester` };
}

function plexWatchUrl(title: string): string | null {
  const plex = listMediaServers().find((server) => server.kind === "plex");
  if (!plex) return null;
  let parsed: URL;
  try {
    parsed = new URL(plex.baseUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const base = plex.baseUrl.replace(/\/+$/, "");
  return `${base}/web/index.html#!/search?query=${encodeURIComponent(title)}`;
}

/** Year, kind, length, score — the one line a person scans before reading anything. */
function factsFor(title: ShelfTitle): string[] {
  const facts: string[] = [];
  if (title.year) facts.push(String(title.year));
  facts.push(title.mediaType === "tv" ? "Series" : "Film");
  if (title.runtimeMinutes) facts.push(formatRuntime(title.runtimeMinutes));
  if (title.mediaType === "tv" && title.seasonCount) {
    facts.push(`${title.seasonCount} ${title.seasonCount === 1 ? "season" : "seasons"}`);
  }
  if (title.status) facts.push(title.status);
  if (title.voteAverage) facts.push(`${title.voteAverage.toFixed(1)}/10`);
  return facts;
}

export default async function TitlePage({
  params,
}: {
  params: Promise<{ mediaType: string; tmdbId: string }>;
}) {
  const { mediaType: rawType, tmdbId: rawId } = await params;
  const mediaType = toMediaType(rawType);
  const tmdbId = toTmdbId(rawId);
  if (!mediaType || tmdbId === null) notFound();

  const { title, state } = await detailFor(mediaType, tmdbId);
  if (state === "notfound") notFound();

  const current = await getSessionUser();
  const isAdmin = current?.role === "admin";

  if (!title) {
    const unconfigured = state === "unconfigured";
    return (
      <main className="mx-auto w-full max-w-2xl px-4 pb-24 pt-12 sm:px-6 sm:pt-16">
        <Link
          href="/browse"
          className="inline-flex items-center gap-1.5 rounded text-sm text-muted hover:text-foreground"
        >
          <span aria-hidden="true">←</span> Browse
        </Link>
        <div className="mt-8 rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">
            {unconfigured ? "TMDB isn’t connected." : "We couldn’t load this title."}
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
      </main>
    );
  }

  const full = posterUrl(title.posterPath, "w342");
  const retina = posterUrl(title.posterPath, "w500");
  const facts = factsFor(title);
  const cast = title.cast?.slice(0, 6) ?? [];
  const genres = titleGenres(mediaType, title.genres, title.genreIds);
  const seasons = title.seasons ?? [];
  const trailers = title.trailers ?? [];
  // SQLite only: the row this person may already have, or why they cannot ask.
  const requestState = getRequestState(mediaType, tmdbId, { actor: current });
  // One read for the whole season grid, and only when there is a grid to draw.
  // Null means the show has no episode index, so a card claims nothing.
  const seasonCounts = mediaType === "tv" && seasons.length > 0 ? seasonOwnership(tmdbId) : null;
  const sourceLabel =
    requestState.sources.length === 1 ? librarySourceLabel(requestState.sources[0]!) : "Plex";
  const watchOnPlexUrl = requestState.sources.includes("plex") ? plexWatchUrl(title.title) : null;
  after(() => ensureArrPresenceFresh());

  return (
    <main className="mx-auto w-full max-w-7xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12">
      <Link
        href="/browse"
        className="inline-flex items-center gap-1.5 rounded text-sm text-muted hover:text-foreground"
      >
        <span aria-hidden="true">←</span> Browse
      </Link>

      <article className="mt-6 flex flex-col gap-8 sm:mt-8 sm:flex-row sm:items-start sm:gap-10">
        <div className="w-[9.5rem] shrink-0 sm:w-[15rem]">
          <div className="relative aspect-[2/3] overflow-hidden rounded-[var(--radius)] border border-border bg-elevated">
            {full ? (
              <img
                src={full}
                srcSet={retina ? `${full} 1x, ${retina} 2x` : undefined}
                alt={`${title.title}${title.year ? ` (${title.year})` : ""} poster`}
                loading="eager"
                fetchPriority="high"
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
            <AvailabilityTag sources={requestState.sources} />
          </div>
        </div>

        <div className="min-w-0 flex-1">
          <h1 className="text-balance text-[1.75rem] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[2.25rem]">
            {title.title}
          </h1>

          <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            {facts.map((fact, index) => (
              <Fragment key={`${fact}-${index}`}>
                {index > 0 ? <span aria-hidden="true">·</span> : null}
                <span>{fact}</span>
              </Fragment>
            ))}
          </p>

          <div className="mt-6 flex flex-wrap items-start gap-3">
            <RequestControl
              mediaType={mediaType}
              tmdbId={tmdbId}
              tvdbId={title.externalIds?.tvdbId ?? null}
              initial={toView(requestState)}
              isAdmin={isAdmin}
              setupHref="/requests"
              className=""
            />
            {watchOnPlexUrl ? (
              <a
                href={watchOnPlexUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-border bg-elevated px-3.5 text-xs font-medium text-foreground transition-colors hover:border-accent"
              >
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="h-3 w-3 text-[#e5a00d]">
                  <path d="M8 5.14v14l11-7-11-7z" />
                </svg>
                Watch on Plex
              </a>
            ) : null}
          </div>

          {title.tagline ? (
            <p className="mt-4 max-w-[46ch] text-base italic leading-relaxed text-muted">{title.tagline}</p>
          ) : null}

          {title.overview ? (
            <p className="mt-5 max-w-[62ch] text-base leading-relaxed text-foreground/90">{title.overview}</p>
          ) : (
            <p className="mt-5 text-base text-muted">No overview yet.</p>
          )}

          {genres.length > 0 ? (
            <ul role="list" className="mt-6 flex flex-wrap gap-2">
              {genres.map(({ name, genre }) => (
                <li key={`${name}-${genre?.slug ?? "plain"}`}>
                  {genre ? (
                    <Link
                      href={genreHref(genre.slug)}
                      data-genre-link={genre.slug}
                      className="inline-flex rounded-full border border-border px-3 py-1 text-xs text-muted transition-colors hover:border-muted hover:text-foreground hover:underline hover:underline-offset-4"
                    >
                      {name}
                    </Link>
                  ) : (
                    <span className="inline-flex rounded-full border border-border px-3 py-1 text-xs text-muted">
                      {name}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </article>

      {/* Cast first, seasons second, trailer third: the faces answer "who is in
          it" from the same scroll position the article leaves you at, the
          season rows answer "what is in it" without competing with the chip,
          and the player is a deliberate next step rather than something that
          competes with the poster. Discovery rails come last, once the page has
          answered what this title is. Each block is absent when the payload has
          nothing to show. */}
      <CastRail cast={cast} />
      <SeasonList
        tmdbId={tmdbId}
        seasons={seasons}
        ownership={seasonCounts}
        sourceLabel={sourceLabel}
      />
      <TrailerSection trailers={trailers} />
      <Suspense fallback={null}>
        <DeferredTitleRails title={title} />
      </Suspense>

      {state === "stale" ? (
        <p className="mt-10 text-sm text-muted">
          Showing what we saved earlier — TMDB didn’t answer just now.{" "}
          <RetryButton variant="inline" />
        </p>
      ) : null}
    </main>
  );
}

/**
 * Discovery rails streamed behind `<Suspense>` so cold title pages paint the
 * hero, cast, seasons and trailer immediately without waiting on similar/credit
 * TMDB calls.
 */
async function DeferredTitleRails({ title }: { title: ShelfTitle }) {
  const rails = await getTitleRails(title);
  if (rails.length === 0) return null;
  const drawn = rails.flatMap((rail) => rail.titles);
  const availability = availabilityForTitles(drawn);
  const arrPresence = arrPresenceForTitles(drawn);
  return <TitleRails rails={rails} availability={availability} arrPresence={arrPresence} />;
}