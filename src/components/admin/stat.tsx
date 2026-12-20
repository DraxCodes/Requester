import Link from "next/link";

/**
 * One headline number. Three of these, not eight: the panel leads with the
 * question an admin actually asks, and the rest of the page is the evidence.
 */

export function Stat({
  marker,
  label,
  value,
  href,
  tone = "normal",
  size = "default",
}: {
  marker: "week" | "ready" | "failed" | "pending" | "films" | "series" | "episodes" | "plays";
  label: string;
  value: number;
  href?: string;
  tone?: "normal" | "danger";
  /** `compact` keeps a four-up strip below its page title. */
  size?: "default" | "compact";
}) {
  const body = (
    <>
      <span
        className={`block font-semibold tabular-nums tracking-tight ${
          size === "compact" ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"
        } ${tone === "danger" && value > 0 ? "text-danger" : "text-foreground"}`}
      >
        {value.toLocaleString("en-GB")}
      </span>
      <span className="mt-1 block text-xs leading-relaxed text-muted">{label}</span>
    </>
  );

  const className = "block rounded-[calc(var(--radius)-0.35rem)] p-1 transition-colors";

  return href ? (
    <Link href={href} data-stat={marker} data-value={value} className={`${className} hover:bg-elevated`}>
      {body}
    </Link>
  ) : (
    <div data-stat={marker} data-value={value} className={className}>
      {body}
    </div>
  );
}