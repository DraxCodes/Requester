import Link from "next/link";
import { BarList, type BarRow } from "@/components/admin/bar-list";
import { AdminSectionNav } from "@/components/admin/section-nav";
import { Stat } from "@/components/admin/stat";
import { formatDay, plural } from "@/lib/format";
import { GENRES, genreBySlug } from "@/lib/genres";
import { readMediaVault } from "@/server/admin/vault";
import { requireAdmin } from "@/server/auth/session";
import { relativeTime } from "@/server/settings";
import { VaultRefresh } from "./refresh-control";

export const dynamic = "force-dynamic";
export const metadata = { title: "Media vault" };

function genreHrefFor(name: string): string | undefined {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return undefined;
  const bySlug = genreBySlug(normalized);
  if (bySlug) return `/browse?genre=${bySlug.slug}`;

  const match = GENRES.find(
    (genre) =>
      genre.label.toLowerCase() === normalized ||
      genre.movie?.label.toLowerCase() === normalized ||
      genre.movie?.shortLabel.toLowerCase() === normalized ||
      genre.tv?.label.toLowerCase() === normalized ||
      genre.tv?.shortLabel.toLowerCase() === normalized,
  );
  return match ? `/browse?genre=${match.slug}` : undefined;
}

/**
 * The media vault.
 *
 * Every number is a SQLite read: a page render never opens a socket to Plex or
 * Sonarr. Refresh is the only admin write, and a failed half keeps its last
 * snapshot rather than emptying the page. The request path separately keeps the
 * Plex title index fresh; it never sweeps playback history.
 */
export default async function MediaVaultPage() {
  await requireAdmin();

  const now = Date.now();
  const vault = readMediaVault(now);
  const plex = vault.plex;
  const configured = plex !== null && plex.readable;
  const hasSnapshot = configured && plex.lastSyncedAt !== null;
  const canRefresh =
    (plex !== null && plex.readable) ||
    (vault.sonarr.configured && vault.sonarr.readable);

  const genreRows: BarRow[] = vault.genres.map((row) => ({
    key: row.genre,
    label: row.genre,
    value: row.total,
    detail: [
      row.movie > 0 ? plural(row.movie, "film", "films") : null,
      row.tv > 0 ? plural(row.tv, "series", "series") : null,
    ]
      .filter((part): part is string => part !== null)
      .join(" · "),
    href: genreHrefFor(row.genre),
  }));

  const popularRows: BarRow[] = vault.popular.map((row) => ({
    key: `${row.mediaType}:${row.tmdbId}`,
    label: row.title ?? "A title no longer in the library",
    value: row.plays,
    detail: `${plural(row.plays, "play", "plays")} · ${
      row.mediaType === "movie" ? "Film" : "Series"
    }`,
    href: row.title ? `/browse/${row.mediaType}/${row.tmdbId}` : undefined,
  }));

  const onAirSection = (
    <section aria-labelledby="onair-heading" className="mt-10">
      <h2
        id="onair-heading"
        className="text-lg font-semibold tracking-tight text-foreground"
      >
        On air
      </h2>
      <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
        From Sonarr’s tracked series.
      </p>

      {!vault.sonarr.configured ? (
        <p className="mt-4 text-sm leading-relaxed text-muted">
          Sonarr isn’t configured, so airing status is unknown.{" "}
          <Link
            href="/settings/integrations"
            className="rounded underline underline-offset-4 hover:text-foreground"
          >
            Configure Sonarr
          </Link>
        </p>
      ) : !vault.sonarr.readable ? (
        <p className="mt-4 text-sm leading-relaxed text-muted">
          Sonarr’s key can’t be read. Save it again on Integrations.
        </p>
      ) : vault.sonarr.syncedAt === null ? (
        <p className="mt-4 text-sm leading-relaxed text-muted">
          Sonarr hasn’t been checked yet. Refresh to read it.
        </p>
      ) : (
        <>
          {vault.sonarr.error ? (
            <p className="mt-4 text-sm leading-relaxed text-danger">
              {vault.sonarr.error === "refused"
                ? "Sonarr rejected the stored API key."
                : "Couldn’t reach Sonarr."}{" "}
              Showing the last check from {relativeTime(vault.sonarr.syncedAt.getTime(), now)}.
            </p>
          ) : null}
          <p className="mt-3 text-sm text-foreground" data-vault-continuing>
            {plural(vault.sonarr.continuing, "series still airing", "series still airing")}
          </p>
          <h3 className="mt-5 text-sm font-medium text-foreground">Next episodes</h3>
          {vault.sonarr.nextEpisodes.length === 0 ? (
            <p className="mt-3 text-sm leading-relaxed text-muted">
              Nothing scheduled in the next two weeks.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-border" data-vault-next-episodes>
              {vault.sonarr.nextEpisodes.map((episode) => {
                const label = `${episode.seriesTitle} · S${episode.seasonNumber}E${
                  episode.episodeNumber
                }${episode.title ? ` ${episode.title}` : ""}`;
                return (
                  <li
                    key={`${episode.seriesTvdbId}:${episode.seasonNumber}:${episode.episodeNumber}`}
                    className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2"
                  >
                    {episode.seriesTmdbId !== null ? (
                      <Link
                        href={`/browse/tv/${episode.seriesTmdbId}`}
                        className="rounded text-sm font-medium text-foreground underline-offset-4 hover:underline"
                      >
                        {label}
                      </Link>
                    ) : (
                      <span className="text-sm font-medium text-foreground">{label}</span>
                    )}
                    <span className="text-xs text-muted">
                      {formatDay(episode.airDate.getTime())}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      <div className="max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Media vault
        </h1>
        <p className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">
          What is on the shelves, from the last Plex sync. Counts are titles Plex matched to
          TMDB; unmatched files are not counted.
        </p>

        <AdminSectionNav current="vault" />

        {hasSnapshot || canRefresh ? (
          <div className="mt-5 rounded-[var(--radius)] border border-border bg-surface px-4 py-3">
            <VaultRefresh
              disabled={!canRefresh}
              caption={
                <p className="text-xs text-muted">
                  Last read: Plex{" "}
                  {plex?.lastSyncedAt ? relativeTime(plex.lastSyncedAt.getTime(), now) : "never"} ·{" "}
                  Sonarr{" "}
                  {vault.sonarr.syncedAt
                    ? relativeTime(vault.sonarr.syncedAt.getTime(), now)
                    : "not checked"}
                  .
                </p>
              }
            />
          </div>
        ) : null}

        {!configured ? (
          <div className="mt-8 rounded-[var(--radius)] border border-dashed border-border p-5">
            <p className="text-sm font-medium text-foreground">
              {plex === null ? "Plex isn’t configured." : "Plex’s token can’t be read."}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              {plex === null
                ? "The vault reads its library inventory from Plex. Add the address and token on Integrations, then refresh."
                : "Save the Plex token again on Integrations. The stored value no longer opens with this instance’s encryption key."}
            </p>
            <Link
              href="/settings/integrations"
              className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
            >
              Go to Integrations
            </Link>
          </div>
        ) : !hasSnapshot ? (
          <>
            {plex.lastSyncError ? (
              <p className="mt-4 text-sm leading-relaxed text-danger">
                {plex.lastSyncError === "refused"
                  ? "Plex rejected the stored token. Save a new token on Integrations, then refresh."
                  : plex.lastSyncError === "notfound"
                    ? "That Plex address didn’t answer with a library. Check the URL on Integrations."
                    : "Couldn’t reach Plex. Nothing has been synced yet."}
              </p>
            ) : null}
            <div className="mt-8 rounded-[var(--radius)] border border-dashed border-border p-5">
              <p className="text-sm font-medium text-foreground">Nothing has been synced yet.</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Refresh to read the library. The first sync can take a moment on a large
                collection.
              </p>
            </div>
          </>
        ) : (
          <>
            {plex.lastSyncError ? (
              <p className="mt-4 text-sm leading-relaxed text-danger">
                {plex.lastSyncError === "refused"
                  ? "Plex rejected the stored token. Save a new token on Integrations; showing the last synced library."
                  : plex.lastSyncError === "notfound"
                    ? "That Plex address didn’t answer with a library. Showing the last synced library."
                    : "Couldn’t reach Plex. Showing the last synced library."}
              </p>
            ) : null}

            <section aria-labelledby="glance-heading" className="mt-8">
              <h2
                id="glance-heading"
                className="text-lg font-semibold tracking-tight text-foreground"
              >
                At a glance
              </h2>
              <div className="mt-3 grid grid-cols-2 gap-2 rounded-[var(--radius)] border border-border bg-surface p-4 sm:grid-cols-4">
                <Stat marker="films" label="Films" value={vault.counts.movies} size="compact" />
                <Stat marker="series" label="Series" value={vault.counts.series} size="compact" />
                <Stat marker="episodes" label="Episodes" value={vault.counts.episodes} size="compact" />
                <Stat marker="plays" label="Plays this week" value={vault.counts.plays} size="compact" />
              </div>
            </section>

            <section aria-labelledby="genres-heading" className="mt-10">
              <h2
                id="genres-heading"
                className="text-lg font-semibold tracking-tight text-foreground"
              >
                Genres
              </h2>
              <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
                A title can be in more than one genre.
              </p>
              {genreRows.length === 0 ? (
                <p className="mt-4 text-sm leading-relaxed text-muted">
                  Plex didn’t return genre tags for this library. Sync again after Plex
                  finishes matching titles.
                </p>
              ) : (
                <div data-vault-section="genres">
                  <BarList rows={genreRows} label="Genres by title count" />
                </div>
              )}
            </section>

            {onAirSection}

            <section aria-labelledby="popular-heading" className="mt-10">
              <h2
                id="popular-heading"
                className="text-lg font-semibold tracking-tight text-foreground"
              >
                Popular this week
              </h2>
              <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
                Plex playback events in the last seven days. No account or device is stored.
              </p>

              {plex.historyError ? (
                <p className="mt-4 text-sm leading-relaxed text-danger">
                  {plex.historyError === "refused"
                    ? "Plex rejected the stored token for playback history."
                    : plex.historySyncedAt
                      ? `Plex couldn’t be read for playback history. Showing the last snapshot from ${relativeTime(
                          plex.historySyncedAt.getTime(),
                          now,
                        )}.`
                      : "Plex hasn’t answered for playback history yet."}
                </p>
              ) : null}

              {popularRows.length === 0 ? (
                <p className="mt-4 text-sm leading-relaxed text-muted">
                  No playback recorded this week.
                </p>
              ) : (
                <div data-vault-section="popular">
                  <BarList rows={popularRows} label="Most played titles this week" />
                </div>
              )}
            </section>

            <section aria-labelledby="untracked-heading" className="mt-10">
              <h2
                id="untracked-heading"
                className="text-lg font-semibold tracking-tight text-foreground"
              >
                In Plex, not in Sonarr
              </h2>
              <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
                Series the library has that Sonarr isn’t tracking.
              </p>

              {!vault.sonarr.configured ? (
                <p className="mt-4 text-sm leading-relaxed text-muted">
                  Configure Sonarr to compare the two.{" "}
                  <Link
                    href="/settings/integrations"
                    className="rounded underline underline-offset-4 hover:text-foreground"
                  >
                    Go to Integrations
                  </Link>
                </p>
              ) : !vault.sonarr.readable ? (
                <p className="mt-4 text-sm leading-relaxed text-muted">
                  Sonarr’s key can’t be read. Save it again on Integrations.
                </p>
              ) : vault.sonarr.syncedAt === null ? (
                <p className="mt-4 text-sm leading-relaxed text-muted">
                  Sonarr hasn’t been checked yet. Refresh once, then this comparison can run.
                </p>
              ) : vault.untracked === null || vault.untracked.total === 0 ? (
                <p className="mt-4 text-sm leading-relaxed text-muted">
                  Every series in Plex is tracked in Sonarr.
                </p>
              ) : (
                <>
                  <p className="mt-3 text-sm text-foreground" data-vault-untracked-count>
                    {plural(
                      vault.untracked.total,
                      "series is",
                      "series are",
                    )}{" "}
                    in Plex but not tracked in Sonarr.
                  </p>
                  <ul className="mt-2 divide-y divide-border" data-vault-untracked>
                    {vault.untracked.rows.map((row) => (
                      <li key={row.tmdbId} className="py-2">
                        <Link
                          href={`/browse/tv/${row.tmdbId}`}
                          className="rounded text-sm font-medium text-foreground underline-offset-4 hover:underline"
                        >
                          {row.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {vault.untracked.total > vault.untracked.rows.length ? (
                    <p className="mt-2 text-xs text-muted">
                      And {vault.untracked.total - vault.untracked.rows.length} more not listed
                      here.
                    </p>
                  ) : null}
                </>
              )}
            </section>

            <section aria-labelledby="recent-heading" className="mt-10">
              <h2
                id="recent-heading"
                className="text-lg font-semibold tracking-tight text-foreground"
              >
                Recently added
              </h2>
              <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
                The newest titles Plex reported, with when it added them.
              </p>
              {vault.recent.length === 0 ? (
                <p className="mt-3 text-sm leading-relaxed text-muted">
                  Plex didn’t report when these titles were added.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-border" data-vault-recent>
                  {vault.recent.map((row) => (
                    <li
                      key={`${row.mediaType}:${row.tmdbId}`}
                      className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2"
                    >
                      <Link
                        href={`/browse/${row.mediaType}/${row.tmdbId}`}
                        className="rounded text-sm font-medium text-foreground underline-offset-4 hover:underline"
                      >
                        {row.title}
                      </Link>
                      <span className="text-xs text-muted">
                        {row.mediaType === "movie" ? "Film" : "Series"} ·{" "}
                        {relativeTime(row.addedAt.getTime(), now)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}

        {!hasSnapshot && vault.sonarr.configured ? onAirSection : null}

        {hasSnapshot ? (
          <div className="mt-10 border-t border-border pt-5">
            <p className="max-w-[58ch] text-xs leading-relaxed text-muted">
              Titles are what Plex matched to TMDB. Genres and play counts come from Plex;
              airing status comes from Sonarr.
            </p>
          </div>
        ) : null}

        <p className="mt-10 text-sm">
          <Link href="/settings" className="text-muted underline underline-offset-4 hover:text-foreground">
            Back to Administration
          </Link>
        </p>
      </div>
    </main>
  );
}