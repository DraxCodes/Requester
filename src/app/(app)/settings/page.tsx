import Link from "next/link";
import { requireAdmin } from "@/server/auth/session";
import { getTmdbCredentialSummary, listIntegrations, type IntegrationSummary } from "@/server/settings";
import { SettingsForm, type IntegrationFormValue } from "./settings-form";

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

export default async function SettingsPage() {
  await requireAdmin();

  const integrations = listIntegrations();
  const radarr = integrations.find((row) => row.type === "radarr") ?? null;
  const sonarr = integrations.find((row) => row.type === "sonarr") ?? null;
  const tmdb = getTmdbCredentialSummary();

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

        <SettingsForm
          tmdb={{
            configured: tmdb.configured,
            masked: tmdb.masked,
            kindLabel: tmdb.kindLabel,
            source: tmdb.source,
          }}
          radarr={toFormValue(radarr)}
          sonarr={toFormValue(sonarr)}
        />

        <p className="mt-10 text-sm">
          <Link href="/" className="text-muted underline underline-offset-4 hover:text-foreground">
            Back to the shelf
          </Link>
        </p>
      </div>
    </main>
  );
}