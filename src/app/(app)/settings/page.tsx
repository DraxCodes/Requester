import Link from "next/link";
import { requireAdmin } from "@/server/auth/session";
import { lastAdminReason, listUsers } from "@/server/auth/users";
import { readSchemaStatus } from "@/server/db/schema-status";
import { loadEnv } from "@/server/env";
import {
  checkLine,
  getTmdbCredentialSummary,
  listIntegrations,
  readCheckStamp,
  type IntegrationSummary,
} from "@/server/settings";
import { resolveUpdate } from "@/server/update";
import { AccountsSection, type AccountRow } from "./accounts";
import { SettingsForm, type ArrCheckValue, type IntegrationFormValue } from "./settings-form";
import { UpdateControl } from "./update-control";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

/** Only the fields the screen needs; the encrypted value never leaves the server. */
function toFormValue(row: IntegrationSummary | null): IntegrationFormValue {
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

export default async function SettingsPage() {
  const current = await requireAdmin();

  const integrations = listIntegrations();
  const radarr = integrations.find((row) => row.type === "radarr") ?? null;
  const sonarr = integrations.find((row) => row.type === "sonarr") ?? null;
  const tmdb = getTmdbCredentialSummary();
  const now = Date.now();

  const users = listUsers();
  const accounts: AccountRow[] = users.map((account) => {
    const isSelf = account.id === current.id;
    return {
      ...account,
      isSelf,
      // Reachable only on your own row: the viewer is always an unbanned admin,
      // so any *other* admin has at least the viewer beside them. If you are the
      // only admin, the refusal you would meet is said where the controls would
      // be, instead of arriving as a server error after a click.
      protectedReason: isSelf ? lastAdminReason(account, users) : null,
    };
  });

  const env = loadEnv();
  const schema = readSchemaStatus();
  const update = await resolveUpdate({
    manifestUrl: env.updateManifestUrl,
    appVersion: env.appVersion,
    now,
  });

  return (
    // Same outer width as the header and the shelf, so the cards share the
    // wordmark's left edge; the inner column is what keeps the text readable.
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      <div className="max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">Settings</h1>
        <p className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">
          Keys are encrypted before they are stored. Only the last four characters are ever shown back to
          you.
        </p>

        <section aria-labelledby="keys-heading" className="mt-10">
          <h2 id="keys-heading" className="text-lg font-semibold tracking-tight text-foreground">
            Keys
          </h2>
          <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
            What the shelf reads from and where requests are sent.
          </p>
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
          />
        </section>

        <AccountsSection accounts={accounts} />

        <section aria-labelledby="instance-heading" className="mt-12">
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
            {/* A fact about the release, never an offer to update. The comparison
                is against the version this build reports, so an upgrade corrects
                an old stamp without waiting for another check. */}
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