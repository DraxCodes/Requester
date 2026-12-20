import type { StatusCounts } from "@/server/admin/overview";

/**
 * Four numbers and one thin rule, together: the counts are the legend for the
 * proportions. This is deliberately not a second chart — a status donut beside
 * four status counts says the same thing twice.
 */

const SEGMENTS: Array<{ key: keyof StatusCounts; label: string; swatch: string }> = [
  { key: "requested", label: "On its way", swatch: "bg-muted/40" },
  { key: "downloading", label: "Downloading", swatch: "bg-accent" },
  { key: "pending", label: "Waiting on you", swatch: "bg-muted" },
  { key: "ready", label: "Ready", swatch: "bg-success" },
  { key: "failed", label: "Failed", swatch: "bg-danger" },
];

export function StatusRule({ statuses }: { statuses: StatusCounts }) {
  const total = SEGMENTS.reduce((sum, segment) => sum + statuses[segment.key], 0);
  const hasArchived = statuses.cancelled > 0 || statuses.declined > 0;

  return (
    <div data-status-rule data-total={total} className="mt-4">
      <div aria-hidden="true" className="flex h-2.5 overflow-hidden rounded-full bg-border">
        {total === 0 ? null : (
          SEGMENTS.map((segment) => {
            const value = statuses[segment.key];
            if (value === 0) return null;
            return (
              <span
                key={segment.key}
                className={segment.swatch}
                style={{ width: `${(value / total) * 100}%` }}
              />
            );
          })
        )}
      </div>

      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        {SEGMENTS.map((segment) => (
          <li key={segment.key} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${segment.swatch}`} />
            <span>{segment.label}</span>
            <span className="tabular-nums text-foreground">{statuses[segment.key].toLocaleString("en-GB")}</span>
          </li>
        ))}
      </ul>

      {total === 0 ? (
        <p className="mt-2 text-xs text-muted" data-status-rule-empty>
          {hasArchived ? "No active requests." : "No requests yet."}
        </p>
      ) : null}
    </div>
  );
}