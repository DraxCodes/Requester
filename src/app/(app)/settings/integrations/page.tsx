import { AdminSectionNav } from "@/components/admin/section-nav";
import { requireAdmin } from "@/server/auth/session";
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
  type IntegrationSummary,
} from "@/server/settings";
import { notifySummary } from "@/server/notify";
import { NotifyForm } from "./notify-form";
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

  const plexCheckValue: ArrCheckValue = {
    line: mediaCheckLine(plex, plexCheck, now),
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

        <NotifyForm configured={notify.configured} masked={notify.masked} source={notify.source} />
      </div>
    </main>
  );
}