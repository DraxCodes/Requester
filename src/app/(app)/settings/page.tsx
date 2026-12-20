import Link from "next/link";
import { HealthStrip } from "@/components/admin/health-strip";
import { AdminSectionNav } from "@/components/admin/section-nav";
import { Stat } from "@/components/admin/stat";
import { StatusRule } from "@/components/admin/status-rule";
import { WeeklyChart } from "@/components/admin/weekly-chart";
import { INTEGRATION_TYPES, integrationLabel } from "@/lib/integration";
import { plural } from "@/lib/format";
import {
  askedLabel,
  failureSentence,
  integrationFor,
  requestLabel,
  untitledLabel,
} from "@/lib/request-copy";
import { requireAdmin } from "@/server/auth/session";
import { decryptSecret } from "@/server/crypto";
import { healthFor } from "@/server/admin/health";
import { listFailedRequests, listRecentRequests, readOverview } from "@/server/admin/overview";
import { readSchemaStatus } from "@/server/db/schema-status";
import { loadEnv } from "@/server/env";
import { listMediaServers, readMediaCheck } from "@/server/library";
import { NOTIFY_WEBHOOK_KEY, notifySummary } from "@/server/notify";
import {
  checkLine,
  getTmdbCredentialSummary,
  listIntegrations,
  readCheckStamp,
  relativeTime,
} from "@/server/settings";
import { readSetting } from "@/server/settings/store";
import { resolveUpdate } from "@/server/update";
import { UpdateControl } from "./update-control";

export const dynamic = "force-dynamic";
export const metadata = { title: "Administration" };

function storedNotifyReadable(): boolean {
  const stored = readSetting(NOTIFY_WEBHOOK_KEY);
  if (!stored) return true;
  try {
    decryptSecret(stored);
    return true;
  } catch {
    return false;
  }
}

export default async function SettingsPage() {
  await requireAdmin();

  const now = Date.now();
  const overview = readOverview(now);
  const recent = listRecentRequests(5);
  const failedRequests = listFailedRequests(3);

  const integrations = listIntegrations();
  const configured = INTEGRATION_TYPES.filter((type) =>
    integrations.some((row) => row.type === type),
  );
  const stamps = {
    radarr: readCheckStamp("radarr"),
    sonarr: readCheckStamp("sonarr"),
  };
  const tmdb = getTmdbCredentialSummary();
  const plex = listMediaServers().find((row) => row.kind === "plex") ?? null;
  const plexCheck = plex ? readMediaCheck("plex") : null;
  const notify = notifySummary();
  const notifyReadable = notify.readable && storedNotifyReadable();
  const schema = readSchemaStatus();

  const unreadable = [
    ...(!tmdb.readable ? ["TMDB"] : []),
    ...integrations.filter((row) => !row.readable).map((row) => integrationLabel(row.type)),
    ...(plex && !plex.readable ? ["Plex"] : []),
    ...(!notifyReadable ? ["Alerts"] : []),
  ];

  const health = healthFor({
    tmdbConfigured: tmdb.configured,
    configured,
    stamps,
    schemaCurrent: schema.current,
    unreadable,
    plex: plex
      ? {
          configured: true,
          readable: plex.readable,
          check: plexCheck,
          lastSyncedAt: plex.lastSyncedAt,
          lastSyncError: plex.lastSyncError,
        }
      : null,
  });

  const plexFact = !plex
    ? "Plex not configured"
    : !plex.readable
      ? "Plex · token unreadable"
      : plexCheck?.ok === false
        ? `Plex · Last check failed · ${relativeTime(plexCheck.at, now)}`
        : plex.lastSyncError
          ? plex.lastSyncedAt
            ? `Plex · Last sync failed (synced ${relativeTime(plex.lastSyncedAt.getTime(), now)})`
            : "Plex · Last sync failed"
          : plexCheck?.ok === true
            ? `Plex · Last check passed · ${relativeTime(plexCheck.at, now)}`
            : plex.lastSyncedAt
              ? `Plex · Synced ${relativeTime(plex.lastSyncedAt.getTime(), now)}`
              : "Plex · Not tested yet";

  const alertsFact = !notifyReadable
    ? "Alerts · webhook unreadable"
    : notify.configured
      ? "Alerts webhook set"
      : "Alerts webhook not set";

  const facts = [
    !tmdb.readable ? "TMDB key unreadable" : tmdb.configured ? "TMDB configured" : "TMDB not configured",
    ...INTEGRATION_TYPES.map((type) => {
      const label = integrationLabel(type);
      const row = integrations.find((item) => item.type === type);
      if (!row) return `${label} not configured`;
      if (!row.readable) return `${label} · key unreadable`;
      return `${label} · ${checkLine(stamps[type], true, now) ?? "Not tested yet"}`;
    }),
    plexFact,
    alertsFact,
    schema.current
      ? `Schema current (${schema.applied} of ${schema.expected})`
      : `Schema behind (${schema.applied} of ${schema.expected})`,
  ];

  const env = loadEnv();
  const update = await resolveUpdate({
    manifestUrl: env.updateManifestUrl,
    appVersion: env.appVersion,
    now,
  });

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      <div className="max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Administration
        </h1>
        <p className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">
          This instance at a glance. Counts come from the request records and the account list; the
          app keeps no event log.
        </p>

        <AdminSectionNav current="overview" />

        <HealthStrip tone={health.tone} line={health.line} facts={facts} href={health.href} linkLabel={health.linkLabel} />

        <section aria-labelledby="requests-heading" className="mt-10">
          <h2 id="requests-heading" className="text-lg font-semibold tracking-tight text-foreground">
            Requests
          </h2>
          <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
            What people have asked for, and where it stands.
          </p>

          <div className="mt-4 grid grid-cols-2 gap-2 rounded-[var(--radius)] border border-border bg-surface p-4 sm:grid-cols-4">
            <Stat marker="week" label="Asked this week" value={overview.thisWeek} />
            <Stat
              marker="pending"
              label="Waiting on you"
              value={overview.statuses.pending}
              href={overview.statuses.pending > 0 ? "/requests#queue" : undefined}
            />
            <Stat marker="ready" label="Ready to watch" value={overview.statuses.ready} />
            <Stat
              marker="failed"
              label="Failed"
              value={overview.statuses.failed}
              tone="danger"
              href={overview.statuses.failed > 0 ? "#attention" : undefined}
            />
          </div>

          <StatusRule statuses={overview.statuses} />

          {overview.statuses.failed > 0 ? (
            <div
              id="attention"
              className="mt-6 rounded-[var(--radius)] border border-danger/30 bg-surface p-4"
            >
              <h3 className="text-sm font-semibold tracking-tight text-foreground">Needs attention</h3>
              <ul className="mt-2 divide-y divide-border">
                {failedRequests.map((item) => {
                  const name =
                    item.title ?? untitledLabel(item.mediaType);
                  const sentence = failureSentence(
                    item.lastError,
                    integrationFor(item.mediaType),
                    { isAdmin: true },
                  );
                  return (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0" data-attention-request>
                      <Link
                        href={`/browse/${item.mediaType}/${item.tmdbId}`}
                        className="rounded text-sm font-medium text-foreground underline-offset-4 hover:underline"
                      >
                        {name}
                      </Link>
                      <p className="mt-1 text-xs text-muted">
                        {item.requestedBy ? `asked by ${item.requestedBy} · ` : ""}
                        {askedLabel(item.createdAt, now)}
                      </p>
                      {sentence ? <p className="mt-1 text-sm leading-relaxed text-danger">{sentence}</p> : null}
                    </li>
                  );
                })}
              </ul>
              {overview.statuses.failed > failedRequests.length ? (
                <p className="mt-2 text-xs text-muted">
                  <Link href="/requests" className="rounded underline underline-offset-4 hover:text-foreground">
                    And {overview.statuses.failed - failedRequests.length} more on Requests
                  </Link>
                </p>
              ) : null}
            </div>
          ) : null}

          <WeeklyChart weeks={overview.weeks} historyTotal={overview.total} />
        </section>

        <section aria-labelledby="recent-heading" className="mt-10">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="recent-heading" className="text-lg font-semibold tracking-tight text-foreground">
              Recent requests
            </h2>
            <Link
              href="/requests"
              className="rounded text-sm text-muted underline underline-offset-4 hover:text-foreground"
            >
              See all requests
            </Link>
          </div>

          {recent.length === 0 ? (
            <div className="mt-3 rounded-[var(--radius)] border border-dashed border-border p-5">
              <p className="text-sm leading-relaxed text-muted">
                Nothing asked for yet. Find a film or a series, and ask for it from its page.
              </p>
              <Link
                href="/browse"
                className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
              >
                Browse titles
              </Link>
            </div>
          ) : (
            <ul className="mt-2 divide-y divide-border" data-recent-requests>
              {recent.map((item) => {
                const name =
                  item.title ?? untitledLabel(item.mediaType);
                return (
                  <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-3">
                    <Link
                      href={`/browse/${item.mediaType}/${item.tmdbId}`}
                      className="rounded text-sm font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      {name}
                    </Link>
                    <p className="text-xs text-muted">
                      <span className="text-foreground">{requestLabel(item.status, integrationFor(item.mediaType))}</span>
                      {" · "}
                      {item.origin === "arr"
                        ? `in ${integrationLabel(integrationFor(item.mediaType))} · `
                        : item.requestedBy
                          ? `asked by ${item.requestedBy} · `
                          : ""}
                      {askedLabel(item.createdAt, now)}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="accounts-heading" className="mt-10">
          <h2 id="accounts-heading" className="text-lg font-semibold tracking-tight text-foreground">
            Accounts
          </h2>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-surface px-4 py-3">
            <p className="text-sm text-muted" data-account-summary>
              <span className="tabular-nums text-foreground">
                {plural(overview.accounts.total, "account", "accounts")}
              </span>{" "}
              ·{" "}
              <span className="tabular-nums text-foreground">
                {plural(overview.accounts.admins, "admin", "admins")}
              </span>
              {overview.accounts.banned > 0 ? (
                <>
                  {" "}
                  ·{" "}
                  <span className="tabular-nums text-foreground">
                    {plural(overview.accounts.banned, "banned account", "banned accounts")}
                  </span>
                </>
              ) : null}
            </p>
            <Link
              href="/settings/accounts"
              className="rounded text-sm text-foreground underline underline-offset-4 hover:text-accent"
            >
              Manage accounts
            </Link>
          </div>
        </section>

        <section aria-labelledby="instance-heading" id="instance" className="mt-10">
          <h2 id="instance-heading" className="text-lg font-semibold tracking-tight text-foreground">
            Instance
          </h2>
          <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
            What this instance is running.
          </p>

          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              <dt className="w-24 shrink-0 text-muted">Version</dt>
              <dd className="font-mono text-foreground">{env.appVersion}</dd>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              <dt className="w-24 shrink-0 text-muted">Database</dt>
              <dd className="min-w-0 break-all font-mono text-foreground">{env.databasePath}</dd>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              <dt className="w-24 shrink-0 text-muted">Schema</dt>
              <dd className={schema.current ? "text-foreground" : "text-danger"}>
                {schema.current
                  ? `Current (${schema.applied} of ${schema.expected} migrations)`
                  : `Behind (${schema.applied} of ${schema.expected} migrations) — run npm run db:migrate and restart.`}
              </dd>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <dt className="w-24 shrink-0 text-muted">Update</dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-foreground">
                <span data-update-line>{update.line}</span>
                {update.canCheck ? <UpdateControl /> : null}
              </dd>
            </div>
          </dl>
        </section>

        <p className="mt-10 text-sm">
          <Link href="/" className="text-muted underline underline-offset-4 hover:text-foreground">
            Back to the shelf
          </Link>
        </p>
      </div>
    </main>
  );
}