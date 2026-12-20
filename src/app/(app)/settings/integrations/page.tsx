import { Suspense } from "react";
import Link from "next/link";
import { AdminSectionNav } from "@/components/admin/section-nav";
import { requireAdmin } from "@/server/auth/session";
import { decryptSecret } from "@/server/crypto";
import {
  listMediaServers,
  mediaCheckLine,
  mediaSyncLine,
  readMediaCheck,
} from "@/server/library";
import {
  checkLine,
  getTmdbCredentialSummary,
  listIntegrations,
  readCheckStamp,
  relativeTime,
  type IntegrationSummary,
} from "@/server/settings";
import { readSetting } from "@/server/settings/store";
import { INTEGRATION_TYPES, integrationLabel, type IntegrationType } from "@/lib/integration";
import { failureSentence } from "@/lib/request-copy";
import { diskspaceLine, formatBytes, listChoices, storedDefaults } from "@/server/arr";
import { readCapacity, type Capacity } from "@/server/capacity";
import { approximate } from "@/server/capacity/estimate";
import { readStorageFloorGb } from "@/server/capacity/floor";
import { readApprovalSettings } from "@/server/capacity/approval";
import { NOTIFY_WEBHOOK_KEY, notifySummary } from "@/server/notify";
import { NotifyForm } from "./notify-form";
import { StorageFloorForm } from "./storage-floor-form";
import { ApprovalForm } from "./approval-form";
import { DefaultsForm } from "./defaults-form";
import { PresetsForm } from "./presets-form";
import { SettingsForm, type ArrCheckValue, type IntegrationFormValue } from "../settings-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Integrations" };

/** Only the fields the screen needs; the encrypted value never leaves the server. */
function toFormValue(
  row: { label: string; baseUrl: string; maskedSecret: string; readable: boolean } | null,
): IntegrationFormValue {
  return row
    ? {
        label: row.label,
        baseUrl: row.baseUrl,
        maskedSecret: row.maskedSecret,
        readable: row.readable,
      }
    : null;
}

function toCheckValue(
  type: IntegrationSummary["type"],
  row: IntegrationSummary | null,
  now: number,
): ArrCheckValue {
  const stamp = readCheckStamp(type);
  return {
    line: checkLine(stamp, row !== null, now),
    failed: row !== null && stamp !== null && !stamp.ok,
  };
}

function storedNotifyIsReadable(): boolean {
  const stored = readSetting(NOTIFY_WEBHOOK_KEY);
  if (!stored) return true;
  try {
    decryptSecret(stored);
    return true;
  } catch {
    return false;
  }
}

async function RequestDefaultsList({
  configuredTypes,
}: {
  configuredTypes: IntegrationType[];
}) {
  if (configuredTypes.length === 0) {
    return <p className="mt-3 text-sm text-muted">Connect Radarr or Sonarr to choose defaults.</p>;
  }

  const rows = await Promise.all(
    configuredTypes.map(async (type) => {
      const current = storedDefaults(type);
      const choices = await listChoices(type);
      return { type, current, choices };
    }),
  );

  return (
    <div className="mt-3 space-y-3">
      {rows.map(({ type, current, choices }) => {
        if (!choices.ok) {
          const name = integrationLabel(type);
          return (
            <div
              key={type}
              className="rounded-[calc(var(--radius)-0.25rem)] border border-border bg-surface p-4 text-sm"
              data-request-defaults={type}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-semibold tracking-tight text-foreground">{name}</h3>
                <Link
                  href="/requests?setup=1"
                  className="rounded text-xs text-foreground underline underline-offset-4 hover:text-accent"
                >
                  Configure
                </Link>
              </div>
              <p className="mt-1 text-muted">
                {current
                  ? `Profile #${current.qualityProfileId} · ${current.rootFolder}`
                  : "Not set yet."}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-danger">
                {failureSentence(choices.failure, type, { isAdmin: true })}
              </p>
            </div>
          );
        }

        return (
          <DefaultsForm
            key={type}
            type={type}
            current={current}
            qualityProfiles={choices.choices.qualityProfiles}
            rootFolders={choices.choices.rootFolders.map((folder) => ({
              path: folder.path,
              freeLabel: `${formatBytes(folder.freeSpace)} free`,
            }))}
          />
        );
      })}
    </div>
  );
}

function RequestDefaultsFallback({
  configuredTypes,
}: {
  configuredTypes: IntegrationType[];
}) {
  if (configuredTypes.length === 0) {
    return <p className="mt-3 text-sm text-muted">Connect Radarr or Sonarr to choose defaults.</p>;
  }

  return (
    <div className="mt-3 space-y-3">
      {configuredTypes.map((type) => {
        const current = storedDefaults(type);
        return (
          <div
            key={type}
            className="rounded-[calc(var(--radius)-0.25rem)] border border-border bg-surface p-4 text-sm"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-semibold tracking-tight text-foreground">
                {integrationLabel(type)}
              </h3>
              <Link
                href="/requests?setup=1"
                className="rounded text-xs text-foreground underline underline-offset-4 hover:text-accent"
              >
                Configure
              </Link>
            </div>
            <p className="mt-1 text-muted">
              {current
                ? `Profile #${current.qualityProfileId} · ${current.rootFolder}`
                : "Not set yet."}
            </p>
            <p className="mt-1 text-xs text-muted">Loading profiles and folders…</p>
          </div>
        );
      })}
    </div>
  );
}

async function StorageCapacityList({
  configuredTypes,
}: {
  configuredTypes: IntegrationType[];
}) {
  if (configuredTypes.length === 0) {
    return <p className="mt-3 text-sm text-muted">Connect Radarr or Sonarr to see it.</p>;
  }

  // Admin-only and on demand: the app never probes a host, it asks each arr how
  // much room the disk it writes to has. Suspended so slow/offline arr never
  // stalls the Integrations form page.
  const storage: { type: IntegrationType; root: string; capacity: Capacity }[] = await Promise.all(
    configuredTypes.map(async (type) => {
      const defaults = storedDefaults(type);
      const root = defaults?.rootFolder ?? null;
      const capacity = await readCapacity({
        mediaType: type === "radarr" ? "movie" : "tv",
        rootFolder: root,
        qualityProfileId: defaults?.qualityProfileId ?? null,
      });
      return { type, root: root ?? "not set", capacity };
    }),
  );

  return (
    <ul role="list" className="mt-3 divide-y divide-border">
      {storage.map(({ type, root, capacity }) => (
        <li key={type} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 text-sm">
          <span className="text-foreground">
            {integrationLabel(type)} <span className="font-mono text-xs text-muted">{root}</span>
          </span>
          <span className="tabular-nums text-muted" data-diskspace={type}>
            {diskspaceLine(capacity.disk)}
            {capacity.estimateBytes !== null ? (
              <>
                {" · "}
                <span data-capacity-estimate={type}>
                  one more is {approximate(capacity.estimateBytes)}
                  {capacity.fits !== null ? `, room for ${capacity.fits}` : ""}
                </span>
              </>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default async function IntegrationsPage() {
  await requireAdmin();

  const integrations = listIntegrations();
  const radarr = integrations.find((row) => row.type === "radarr") ?? null;
  const sonarr = integrations.find((row) => row.type === "sonarr") ?? null;
  const tmdb = getTmdbCredentialSummary();
  const plex = listMediaServers().find((row) => row.kind === "plex") ?? null;
  const plexCheck = readMediaCheck("plex");
  const now = Date.now();
  const notify = notifySummary();
  const notifyReadable = notify.readable && storedNotifyIsReadable();

  const configuredTypes = INTEGRATION_TYPES.filter((type) => integrations.some((row) => row.type === type));

  const plexCheckValue: ArrCheckValue = {
    line:
      plex && plexCheck === null && plex.lastSyncedAt !== null && plex.lastSyncError === null
        ? `Synced ${relativeTime(plex.lastSyncedAt.getTime(), now)} · connection working`
        : mediaCheckLine(plex, plexCheck, now),
    failed: plex !== null && plexCheck !== null && !plexCheck.ok,
  };
  const plexSyncValue: ArrCheckValue = {
    line: mediaSyncLine(plex, now),
    failed: plex !== null && plex.lastSyncError !== null,
  };

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      <div className="max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Integrations
        </h1>
        <p className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">
          What the shelf reads from and where requests are sent. Keys are encrypted before they are
          stored. Only the last four characters are ever shown back to you.
        </p>

        <AdminSectionNav current="integrations" />

        <div className="mt-8">
          <SettingsForm
            tmdb={{
              configured: tmdb.configured,
              masked: tmdb.masked,
              kindLabel: tmdb.kindLabel,
              source: tmdb.source,
              readable: tmdb.readable,
            }}
            radarr={toFormValue(radarr)}
            sonarr={toFormValue(sonarr)}
            radarrCheck={toCheckValue("radarr", radarr, now)}
            sonarrCheck={toCheckValue("sonarr", sonarr, now)}
            plex={toFormValue(plex)}
            plexCheck={plexCheckValue}
            plexSync={plexSyncValue}
          />
        </div>

        <section aria-labelledby="defaults-heading" className="mt-10">
          <h2 id="defaults-heading" className="text-lg font-semibold tracking-tight text-foreground">
            Request defaults
          </h2>
          <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
            The quality profile and root folder every new request uses in each app.
          </p>
          <Suspense fallback={<RequestDefaultsFallback configuredTypes={configuredTypes} />}>
            <RequestDefaultsList configuredTypes={configuredTypes} />
          </Suspense>
        </section>

        <section aria-labelledby="presets-heading" className="mt-10">
          <h2 id="presets-heading" className="text-lg font-semibold tracking-tight text-foreground">
            Quality profiles
          </h2>
          <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
            Requests point at a profile in each app. If nobody has built one, these are the app’s own:
            a 720p set, a 1080p set, and a 1080p set that allows a full Bluray. They are created only
            when you ask, and a profile with the same name is never touched.
          </p>
          {configuredTypes.length === 0 ? (
            <p className="mt-3 text-sm text-muted">Connect Radarr or Sonarr to add them.</p>
          ) : (
            <ul role="list" className="mt-3 space-y-2">
              {configuredTypes.map((type) => (
                <li key={type} className="flex flex-wrap items-center gap-3">
                  <span className="w-24 shrink-0 text-sm text-foreground">{integrationLabel(type)}</span>
                  <PresetsForm type={type} label={integrationLabel(type)} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="storage-heading" className="mt-10">
          <h2 id="storage-heading" className="text-lg font-semibold tracking-tight text-foreground">
            Storage
          </h2>
          <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
            What each app reports for the folder requests land in. This is the disk a new request will
            actually fill, not the disk this container can see.
          </p>
          <Suspense fallback={<p className="mt-3 text-sm text-muted">Checking storage capacity…</p>}>
            <StorageCapacityList configuredTypes={configuredTypes} />
          </Suspense>
          <StorageFloorForm floorGb={readStorageFloorGb()} />
          <ApprovalForm settings={readApprovalSettings()} />
        </section>

        <NotifyForm
          configured={notify.configured}
          masked={notify.masked}
          source={notify.source}
          readable={notifyReadable}
        />
      </div>
    </main>
  );
}