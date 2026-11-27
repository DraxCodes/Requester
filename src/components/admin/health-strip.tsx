import Link from "next/link";
import type { HealthTone } from "@/server/admin/health";

/**
 * The verdict, then the facts it came from.
 *
 * A check stamp is a memory of a test, not a heartbeat: the words are past tense
 * ("last check passed, 2 hours ago"), and the strip never says "Connected". A
 * missing test is "not tested yet", not a failure; only a stamped failure or a
 * schema that is behind earns the danger tone.
 */

export type { HealthTone };

export function HealthStrip({
  tone,
  line,
  facts,
  href,
  linkLabel,
}: {
  tone: HealthTone;
  line: string;
  facts: string[];
  href?: string;
  linkLabel?: string;
}) {
  const dot =
    tone === "success" ? "bg-success" : tone === "danger" ? "bg-danger" : "bg-muted";

  return (
    <section
      aria-label="Instance health"
      data-health
      data-tone={tone}
      className="mt-6 rounded-[var(--radius)] border border-border bg-surface px-4 py-3"
    >
      <p
        className={`flex items-start gap-2 text-sm font-medium leading-relaxed ${
          tone === "danger" ? "text-danger" : "text-foreground"
        }`}
      >
        <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot}`} />
        <span>
          {line}
          {href ? (
            <>
              {" "}
              <Link href={href} className="rounded underline underline-offset-4 hover:text-accent">
                {linkLabel ?? "Open integrations"}
              </Link>
            </>
          ) : null}
        </span>
      </p>
      {facts.length > 0 ? (
        <p className="mt-1 pl-4 text-xs leading-relaxed text-muted">{facts.join(" · ")}</p>
      ) : null}
    </section>
  );
}