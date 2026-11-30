import Link from "next/link";
import { posterUrl } from "@/lib/poster";
import { askedLabel, failureSentence, integrationFor, untitledLabel } from "@/lib/request-copy";
import { LiveRefresh } from "@/components/request/live-refresh";
import { RequestViews } from "@/components/request/request-views";
import { RequestControl } from "@/components/request/request-control";
import {
  VIEW_EMPTY,
  matchesView,
  parseSort,
  parseView,
  sortRequests,
  VIEW_LABEL,
} from "@/lib/request-filter";
import { getSessionUser } from "@/server/auth/session";
import { listChoices, storedDefaults } from "@/server/arr";
import { listRequests, reconcileInFlight, toView, type RequestListItem } from "@/server/requests";
import { listIntegrations } from "@/server/settings";
import { INTEGRATION_TYPES, integrationLabel, type IntegrationType } from "@/lib/integration";
import { RequestSetup, type SetupRow } from "./setup-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Requests" };

/**
 * Everything anyone has asked for.
 *
 * Rendered from SQLite alone: twenty rows must not become twenty arr calls, and
 * the row already holds the last word arr proved. The one socket this page may
 * open is the admin's setup read, and only when the pair is missing or the admin
 * asked to change it (`?setup=1`) — a moment where a five-second wait is the
 * expected cost of a form that lists real profiles.
 *
 * A failed row retries through the same route the chip uses, so there is still
 * exactly one write path in the app.
 */

/** `Film · 1999 · asked by Alex · 3 days ago` — one line, in reading order. */
function metaFor(item: RequestListItem): string {
  const origin =
    item.origin === "arr"
      ? `in ${integrationLabel(integrationFor(item.mediaType))}`
      : item.requestedBy
        ? `asked by ${item.requestedBy}`
        : "asked";
  const parts = [
    item.mediaType === "tv" ? "Series" : "Film",
    item.year ? String(item.year) : null,
    origin,
    askedLabel(item.createdAt),
  ];
  return parts.filter((part): part is string => part !== null).join(" · ");
}

function RequestRow({ item, isAdmin }: { item: RequestListItem; isAdmin: boolean }) {
  const href = `/browse/${item.mediaType}/${item.tmdbId}`;
  const poster = posterUrl(item.posterPath, "w92");
  const name = item.title ?? untitledLabel(item.mediaType);

  return (
    <li className="flex gap-4 py-5">
      {/* Decorative: the title beside it is the one link, so a phone gets a
          48px row target rather than two stops that go to the same place. */}
      <span
        aria-hidden="true"
        className="relative block h-[4.5rem] w-12 shrink-0 overflow-hidden rounded-[calc(var(--radius)-0.35rem)] border border-border bg-elevated"
      >
        {poster ? (
          <img src={poster} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <span className="absolute inset-0 flex items-end p-1.5 text-lg font-semibold text-muted/40">
            {item.title ? item.title.slice(0, 1) : "?"}
          </span>
        )}
      </span>

      <div className="min-w-0 flex-1">
        <Link
          href={href}
          className="rounded text-[0.95rem] font-medium leading-snug text-foreground underline-offset-4 hover:underline"
        >
          {name}
        </Link>
        <p className="mt-1 text-xs text-muted">{metaFor(item)}</p>
        <RequestControl
          mediaType={item.mediaType}
          tmdbId={item.tmdbId}
          tvdbId={item.tvdbId}
          initial={toView(item)}
          isAdmin={isAdmin}
          setupHref="/requests"
          className="mt-3"
          refreshOnMount={false}
        />
      </div>
    </li>
  );
}

export default async function RequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string; view?: string; sort?: string }>;
}) {
  const [{ setup, view: rawView, sort: rawSort }, current] = await Promise.all([searchParams, getSessionUser()]);
  const isAdmin = current?.role === "admin";

  const integrations = listIntegrations();
  const configured = INTEGRATION_TYPES.filter((type) =>
    integrations.some((row) => row.type === type),
  );
  const missing = configured.filter((type) => storedDefaults(type) === null);
  const editing = isAdmin && (missing.length > 0 || setup === "1");

  // Only when the form is on screen: this is the page's one possible arr read.
  const setupRows: SetupRow[] = editing
    ? await Promise.all(
        configured.map(async (type: IntegrationType): Promise<SetupRow> => {
          const choices = await listChoices(type);
          return {
            type,
            current: storedDefaults(type),
            qualityProfiles: choices.ok ? choices.choices.qualityProfiles : [],
            rootFolders: choices.ok ? choices.choices.rootFolders : [],
            failure: choices.ok ? null : failureSentence(choices.failure, type, { isAdmin: true }),
          };
        }),
      )
    : [];

  // The list is the only surface a finished download has: nobody opens a title
  // page to find out it arrived. One library read per app (cached) puts every
  // in-flight row back in line with arr before the page renders.
  await reconcileInFlight().catch(() => 0);

  const items = listRequests();

  const view = parseView(rawView);
  const sort = parseSort(rawSort);
  // The row prints a first name and the session carries a full one: compare the
  // words the person sees, not an id they never do.
  const me = current?.name ? (current.name.trim().split(/\s+/)[0] ?? null) : null;
  const counts = {
    all: items.length,
    waiting: items.filter((item) => matchesView(item, "waiting", me)).length,
    ready: items.filter((item) => matchesView(item, "ready", me)).length,
    mine: items.filter((item) => matchesView(item, "mine", me)).length,
  };
  const visible = sortRequests(items.filter((item) => matchesView(item, view, me)), sort);
  // Nothing polls forever: the timer only exists while something is arriving.
  const inFlight = items.some((item) => item.status === "requested" || item.status === "downloading");

  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      <LiveRefresh active={inFlight} />
      <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">Requests</h1>
      <p className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">
        Everything you and everyone else have asked for — plus anything Radarr or Sonarr already track.
      </p>

      {configured.length === 0 ? (
        <section className="mt-8 rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">Requests aren’t connected yet.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {isAdmin
              ? "Add Radarr or Sonarr in Integrations, then come back to choose where requests go."
              : "Ask your admin to add Radarr or Sonarr in Integrations."}
          </p>
          {isAdmin ? (
            <Link
              href="/settings/integrations"
              className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
            >
              Open integrations
            </Link>
          ) : null}
        </section>
      ) : null}

      {editing ? (
        <section className="mt-8">
          <h2 className="text-lg font-semibold tracking-tight text-foreground">Request defaults</h2>
          <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
            Pick once. Every request uses this pair until you change it.
          </p>
          <RequestSetup rows={setupRows} />
        </section>
      ) : null}

      {!editing && missing.length > 0 ? (
        <section className="mt-8 rounded-[var(--radius)] border border-dashed border-border p-5">
          <p className="text-sm text-foreground">Requests need one setup step.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {isAdmin
              ? "Choose a quality profile and folder for the apps you connected."
              : "Ask your admin to finish request setup."}
          </p>
          {isAdmin ? (
            <Link
              href="/requests?setup=1"
              className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
            >
              Finish setup
            </Link>
          ) : null}
        </section>
      ) : null}

      {isAdmin && !editing && missing.length === 0 && configured.length > 0 ? (
        <p className="mt-6 text-sm text-muted">
          <span className="text-foreground">Saving to</span>{" "}
          {configured.map((type, index) => (
            <span key={type} className="whitespace-nowrap">
              {index > 0 ? " · " : ""}
              {integrationLabel(type)} {storedDefaults(type)?.rootFolder ?? ""}
            </span>
          ))}
          {" · "}
          <Link href="/requests?setup=1" className="rounded text-foreground underline underline-offset-4 hover:text-accent">
            Change
          </Link>
        </p>
      ) : null}

      {items.length > 0 ? <RequestViews view={view} sort={sort} counts={counts} /> : null}

      <section className="mt-10">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">
          {items.length === 0 ? "Nothing yet" : view === "all" ? "All requests" : VIEW_LABEL[view]}
        </h2>

        {visible.length === 0 ? (
          <div className="mt-4 rounded-[var(--radius)] border border-dashed border-border p-5">
            <p className="text-sm leading-relaxed text-muted">
              {VIEW_EMPTY[view]}
              {items.length > 0 ? " Try another cut above." : " Find a film or a series, and ask for it from its page."}
            </p>
            <Link
              href="/browse"
              className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
            >
              Browse titles
            </Link>
          </div>
        ) : (
          <ul role="list" className="mt-2 divide-y divide-border">
            {visible.map((item) => (
              <RequestRow key={item.id} item={item} isAdmin={isAdmin} />
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}