import Link from "next/link";
import { PosterWall } from "@/components/poster/poster-wall";
import { getSessionUser } from "@/server/auth/session";
import { getShelf } from "@/server/metadata";
import { ShelfSearch } from "./shelf-search";

export const dynamic = "force-dynamic";
export const metadata = { title: "Requester" };

/**
 * The shelf.
 *
 * Server-rendered from the metadata cache: the wall is in the first paint, with
 * no spinner and no client fetch. Search narrows the wall that is already on
 * screen; full-catalogue search belongs to the browse lane.
 */
export default async function ShelfPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; refresh?: string }>;
}) {
  const { q, refresh } = await searchParams;
  const query = (q ?? "").trim();
  const shelf = await getShelf({ force: refresh === "1" });
  const current = await getSessionUser();
  const isAdmin = current?.role === "admin";

  const needle = query.toLowerCase();
  const matches = needle
    ? shelf.titles.filter((title) => title.title.toLowerCase().includes(needle))
    : shelf.titles;

  const hasWall = matches.length > 0;
  const showEmpty = !hasWall && !query;

  return (
    <main
      className={`mx-auto w-full max-w-5xl px-4 pb-24 sm:px-6 ${hasWall ? "pt-12 sm:pt-16" : "pt-20 sm:pt-32"}`}
    >
      <div className={hasWall ? "max-w-2xl" : "max-w-xl"}>
        <h1 className="text-balance text-[1.875rem] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[2.5rem] sm:leading-[1.1]">
          What are we watching next?
        </h1>
        <p className="mt-3 max-w-[46ch] text-base leading-relaxed text-muted sm:max-w-[58ch]">
          {hasWall ? (
            <>
              Popular on TMDB this week.{" "}
              <Link
                href="/browse"
                className="font-medium text-foreground underline underline-offset-4 hover:text-accent"
              >
                Browse all
              </Link>
            </>
          ) : (
            emptyLine(shelf.state, isAdmin)
          )}
        </p>

        <div className="mt-7 sm:mt-8">
          <ShelfSearch key={query} initialQuery={query} />
        </div>

        {query ? (
          <div className="mt-4 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
            <p className="text-muted">
              {hasWall
                ? `${matches.length} ${matches.length === 1 ? "title" : "titles"} match “${query}”.`
                : `Nothing matches “${query}”.`}
            </p>
            <Link
              href="/"
              className="rounded font-medium text-foreground underline underline-offset-4 hover:text-accent"
            >
              Clear the search
            </Link>
            {/* The shelf can only narrow the titles it already has. When that
                misses, the catalogue search is one link away rather than a dead
                end that reads as "this title does not exist". */}
            <Link
              href={`/browse?q=${encodeURIComponent(query)}`}
              className="rounded font-medium text-foreground underline underline-offset-4 hover:text-accent"
            >
              Search all of TMDB
            </Link>
          </div>
        ) : null}
      </div>

      {hasWall ? (
        <div className="mt-10 sm:mt-12">
          <PosterWall titles={matches} />
        </div>
      ) : null}

      {shelf.state === "stale" && shelf.titles.length > 0 ? (
        <p className="mt-8 text-sm text-muted">
          Showing the shelf we saved earlier — TMDB didn’t answer just now.{" "}
          <Link href="/?refresh=1" className="font-medium text-foreground underline underline-offset-4">
            Try again
          </Link>
        </p>
      ) : null}

      {showEmpty ? <EmptyShelfNotice state={shelf.state} isAdmin={isAdmin} /> : null}
    </main>
  );
}

function emptyLine(state: "fresh" | "stale" | "unconfigured" | "error", isAdmin: boolean): string {
  // The thesis line survives every empty state, because it is the product, not a
  // status message: the shelf is where you go to find something. Each state only
  // gains the one clause that tells you why it is bare or what to do about it.
  if (state === "unconfigured") {
    return isAdmin
      ? "Nothing requested yet — connect TMDB and go find something."
      : "Nothing requested yet. Ask your admin to connect TMDB.";
  }
  // With the notice below already naming the failure, repeating it here would be
  // the same sentence twice; the thesis line is what keeps the page in voice.
  if (state === "error") return "Nothing requested yet.";
  return "Nothing requested yet — go find something.";
}

function EmptyShelfNotice({
  state,
  isAdmin,
}: {
  state: "fresh" | "stale" | "unconfigured" | "error";
  isAdmin: boolean;
}) {
  if (state === "unconfigured" && !isAdmin) return null;

  // A shelf that reached TMDB and found nothing is not a failure, and the copy
  // must not borrow the failure voice: "couldn't reach TMDB" under a working key
  // sends an admin to check a key that is fine.
  if (state === "fresh") {
    return (
      <div className="mt-10 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
        <p className="text-sm text-foreground">The shelf is empty.</p>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          TMDB had nothing to show this week. The catalogue is still there.
        </p>
        <Link
          href="/browse"
          className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
        >
          Browse the catalogue
        </Link>
      </div>
    );
  }

  return (
    <div className="mt-10 max-w-xl rounded-[var(--radius)] border border-dashed border-border p-5">
      {state === "unconfigured" ? (
        <>
          {/* Name what the setting does, not what the shelf will contain: under
              "Nothing requested yet" a promise of "what everyone is watching"
              reads as content that is missing, and the button beside it opens a
              key form rather than the thing it described. */}
          <p className="text-sm text-foreground">TMDB fills the shelf.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Settings also holds the Radarr and Sonarr keys.
          </p>
          <Link
            href="/settings"
            className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
          >
            Open settings
          </Link>
        </>
      ) : (
        <>
          <p className="text-sm text-foreground">The shelf couldn’t reach TMDB.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {isAdmin
              ? "Check the key in Settings, then try again."
              : "Try again in a moment. If it keeps happening, ask your admin to check the TMDB key."}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href="/?refresh=1"
              className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
            >
              Try again
            </Link>
            {/* One dead endpoint is not a dead catalogue: the three rows and
                the search travel different URLs, so browse can still answer
                while the shelf's list does not. Without this, the only routes
                out of a shelf failure were Settings and a retry of the same
                call. */}
            <Link
              href="/browse"
              className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
            >
              Browse the catalogue
            </Link>
            {isAdmin ? (
              <Link
                href="/settings"
                className="inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
              >
                Open settings
              </Link>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}