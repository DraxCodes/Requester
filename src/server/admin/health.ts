import { INTEGRATION_TYPES, integrationLabel, type IntegrationType } from "@/lib/integration";
import type { CheckStamp } from "@/server/settings";

/**
 * The overview's one-line verdict.
 *
 * Kept out of the route so it can be tested branch by branch: the order of the
 * checks is the policy. A failed check outranks a stale schema, a stale schema
 * outranks a missing key, and "healthy" is only reachable when nothing is
 * missing, nothing is untested and nothing failed.
 *
 * Every sentence is past tense. A stamp is a memory of a test, not a heartbeat;
 * the strip must never say "Connected".
 */

export type HealthTone = "success" | "danger" | "muted";

export type HealthVerdict = {
  tone: HealthTone;
  line: string;
  href?: string;
  linkLabel?: string;
};

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export type PlexHealthInput = {
  configured: boolean;
  readable: boolean;
  check: { ok: boolean; at: number } | null;
  lastSyncedAt: Date | null;
  lastSyncError: string | null;
};

export function healthFor({
  tmdbConfigured,
  configured,
  stamps,
  schemaCurrent,
  unreadable = [],
  plex,
}: {
  tmdbConfigured: boolean;
  configured: IntegrationType[];
  stamps: Record<IntegrationType, CheckStamp | null>;
  schemaCurrent: boolean;
  unreadable?: string[];
  plex?: PlexHealthInput | null;
}): HealthVerdict {
  const plexActive = Boolean(plex?.configured && plex.readable);
  const plexFailed = plexActive && (plex!.check?.ok === false || plex!.lastSyncError !== null);
  const plexUntested =
    plexActive && plex!.check === null && plex!.lastSyncedAt === null && plex!.lastSyncError === null;

  const failedNames = [
    ...configured.filter((type) => stamps[type]?.ok === false).map(integrationLabel),
    ...(plexFailed ? ["Plex"] : []),
  ];
  const untestedNames = [
    ...configured.filter((type) => stamps[type] === null).map(integrationLabel),
    ...(plexUntested ? ["Plex"] : []),
  ];
  const missing = [
    ...(tmdbConfigured ? [] : ["TMDB"]),
    ...INTEGRATION_TYPES.filter((type) => !configured.includes(type)).map(integrationLabel),
  ];

  if (failedNames.length > 0) {
    return {
      tone: "danger",
      line:
        failedNames.length === 1
          ? `Needs attention — ${failedNames[0]!}’s last check failed.`
          : `Needs attention — last checks failed for ${joinNames(failedNames)}.`,
      href: "/settings/integrations",
      linkLabel: "Open integrations",
    };
  }

  if (unreadable.length > 0) {
    return {
      tone: "danger",
      line: `Needs attention — ${joinNames(unreadable)} ${
        unreadable.length === 1 ? "secret can’t" : "secrets can’t"
      } be decrypted with the current ENCRYPTION_KEY.`,
      href: "/settings/integrations",
      linkLabel: "Open integrations",
    };
  }

  if (!schemaCurrent) {
    return {
      tone: "danger",
      line: "Needs attention — the database schema is behind. Run npm run db:migrate and restart.",
      href: "#instance",
      linkLabel: "See instance",
    };
  }

  if (missing.length > 0) {
    return {
      tone: "muted",
      line: `Not configured yet — ${joinNames(missing)} ${
        missing.length === 1 ? "isn’t" : "aren’t"
      } set up.`,
      href: "/settings/integrations",
      linkLabel: "Open integrations",
    };
  }

  if (untestedNames.length > 0) {
    return {
      tone: "muted",
      line: `Configured — ${joinNames(untestedNames)} ${
        untestedNames.length === 1 ? "hasn’t" : "haven’t"
      } been tested yet.`,
      href: "/settings/integrations",
      linkLabel: "Test a connection",
    };
  }

  return {
    tone: "success",
    line: "Healthy — both apps configured and last checks passed.",
    href: "/settings/integrations",
    linkLabel: "Open integrations",
  };
}