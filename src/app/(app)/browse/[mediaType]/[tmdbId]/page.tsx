import { Fragment, cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { posterUrl } from "@/lib/poster";
import { RequestControl } from "@/components/request/request-control";
import { CastRail } from "@/components/title/cast-rail";
import { TrailerSection } from "@/components/title/trailer-section";
import { getSessionUser } from "@/server/auth/session";
import { getTitleDetail, type MediaType, type ShelfTitle } from "@/server/metadata";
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
 * A `readonly string[]` compiles fine if `MediaType` ever gains a member, and
 * the new value would 404 on a route the type system says exists. Keyed by the
 * type, adding a member is a build error here instead — which is the one place
 * that has to decide whether a URL segment is a media type at all.
 */
const MEDIA_TYPES: Record<MediaType, true> = { movie: true, tv: true };

function toMediaType(value: string): MediaType | null {
  // `hasOwn`, not `in`: `"toString" in MEDIA_TYPES` is true, and casting it
  // would send the prototype's name to TMDB as a media type.
  return Object.hasOwn(MEDIA_TYPES, value) ? (value as MediaType) : null;
}

/** Ids are TMDB's integers; anything else is a URL someone typed, not a title. */
function toTmdbId(value: string): number | null {
  if (!/^\d{1,8}$/.test(value)) return null;
  const id = Number(value);
  return id > 0 ? id : null;
}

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

function formatRuntime(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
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
                ? "A key in Settings is all it takes."
                : "Ask your admin to connect TMDB in Settings."
              : "TMDB didn’t answer. Try again in a moment."}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            {unconfigured ? null : (
              <Link
                href={`/browse/${mediaType}/${tmdbId}`}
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
      </main>
    );
  }

  const full = posterUrl(title.posterPath, "w342");
  const retina = posterUrl(title.posterPath, "w500");
  const blur = posterUrl(title.posterPath, "w92");
  const facts = factsFor(title);
  const cast = title.cast?.slice(0, 6) ?? [];
  const trailers = title.trailers ?? [];
  // SQLite only: the row this person may already have, or why they cannot ask.
  const requestState = getRequestState(mediaType, tmdbId);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12">
      <Link
        href="/browse"
        className="inline-flex items-center gap-1.5 rounded text-sm text-muted hover:text-foreground"
      >
        <span aria-hidden="true">←</span> Browse
      </Link>

      <article className="mt-6 flex flex-col gap-8 sm:mt-8 sm:flex-row sm:items-start sm:gap-10">
        <div className="w-[9.5rem] shrink-0 sm:w-[15rem]">
          <div className="relative aspect-[2/3] overflow-hidden rounded-[var(--radius)] border border-border bg-elevated">
            {blur ? (
              <img
                src={blur}
                alt=""
                aria-hidden="true"
                className="absolute inset-0 h-full w-full scale-110 object-cover blur-xl"
              />
            ) : null}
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

          <RequestControl
            mediaType={mediaType}
            tmdbId={tmdbId}
            tvdbId={title.externalIds?.tvdbId ?? null}
            initial={toView(requestState)}
            isAdmin={isAdmin}
            setupHref="/requests"
          />

          {title.tagline ? (
            <p className="mt-4 max-w-[46ch] text-base italic leading-relaxed text-muted">{title.tagline}</p>
          ) : null}

          {title.overview ? (
            <p className="mt-5 max-w-[62ch] text-base leading-relaxed text-foreground/90">{title.overview}</p>
          ) : (
            <p className="mt-5 text-base text-muted">No overview yet.</p>
          )}

          {title.genres && title.genres.length > 0 ? (
            <ul role="list" className="mt-6 flex flex-wrap gap-2">
              {title.genres.map((genre) => (
                <li
                  key={genre}
                  className="rounded-full border border-border px-3 py-1 text-xs text-muted"
                >
                  {genre}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </article>

      {/* Cast first, trailer second: the faces answer "who is in it" from the
          same scroll position the article leaves you at, and the player is a
          deliberate next step rather than something that competes with the
          poster. Both are absent when the payload has nothing to show. */}
      <CastRail cast={cast} />
      <TrailerSection trailers={trailers} />

      {state === "stale" ? (
        <p className="mt-10 text-sm text-muted">
          Showing what we saved earlier — TMDB didn’t answer just now.
        </p>
      ) : null}
    </main>
  );
}