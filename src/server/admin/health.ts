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

export function healthFor({
  tmdbConfigured,
  configured,
  stamps,
  schemaCurrent,
  unreadable = [],
}: {
  tmdbConfigured: boolean;
  configured: IntegrationType[];
  stamps: Record<IntegrationType, CheckStamp | null>;
  schemaCurrent: boolean;
  unreadable?: string[];
}): HealthVerdict {
  const failed = configured.filter((type) => stamps[type]?.ok === false);
  const untested = configured.filter((type) => stamps[type] === null);
  const missing = [
    ...(tmdbConfigured ? [] : ["TMDB"]),
    ...INTEGRATION_TYPES.filter((type) => !configured.includes(type)).map(integrationLabel),
  ];

  if (failed.length > 0) {
    return {
      tone: "danger",
      line:
        failed.length === 1
          ? `Needs attention — ${integrationLabel(failed[0]!)}’s last check failed.`
          : `Needs attention — last checks failed for ${joinNames(failed.map(integrationLabel))}.`,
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

  if (untested.length > 0) {
    return {
      tone: "muted",
      line: `Configured — ${joinNames(untested.map(integrationLabel))} ${
        untested.length === 1 ? "hasn’t" : "haven’t"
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