import { etaLabel, requestLabel, seasonScopeLabel, STALE_FRESHNESS, type RequestWord } from "@/lib/request-copy";

/**
 * The chip, presentational only.
 *
 * One box, five labels, and no state: the island owns the state and the server
 * page owns the first paint, so this file is the one place the shape is drawn
 * and neither caller can make it look like something else.
 *
 * The box is filled accent only where the person can act. Once something is on
 * its way the chip stops looking like a button — it keeps its width, loses the
 * fill and gains a small marker, because a filled control that does nothing is
 * the dead end the rubric marks down.
 */

type Tone = "accent" | "success" | "danger" | "muted";

function toneFor(status: RequestWord | "none"): Tone {
  switch (status) {
    case "requested":
    case "downloading":
    case "inArr":
      return "accent";
    case "ready":
      return "success";
    case "failed":
      return "danger";
    case "none":
    case "cancelled":
    case "pending":
    case "declined":
      return "muted";
  }
}

const TONE_MARKER: Record<Tone, string> = {
  accent: "bg-accent",
  success: "bg-success",
  danger: "bg-danger",
  muted: "bg-muted",
};

const TONE_TEXT: Record<Tone, string> = {
  accent: "text-foreground",
  success: "text-foreground",
  danger: "text-danger",
  muted: "text-muted",
};

function chipSurfaceFor(status: RequestWord): string {
  switch (status) {
    case "ready":
      return "border-success/25 bg-success/10";
    case "inArr":
      return "border-accent/25 bg-accent/10";
    case "pending":
    case "cancelled":
    case "declined":
      return "border-border/70 bg-surface";
    case "failed":
      return "border-danger/30 bg-danger/10";
    case "requested":
    case "downloading":
      return "border-border bg-elevated";
  }
}

export function RequestButton({
  onClick,
  busy = false,
  children,
}: {
  onClick: () => void;
  busy?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-busy={busy || undefined}
      className="inline-flex h-10 min-w-[9.5rem] items-center justify-center gap-2 rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground transition-colors hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-70"
    >
      {children}
    </button>
  );
}

/**
 * An inert state.
 *
 * `tabIndex={-1}` so it is not a tab stop, and a focus ring on `:focus` rather
 * than `:focus-visible` so the ring is visible when the island moves focus here
 * after a flip — a keyboard user who just pressed Ask for it must be able to see
 * where they landed without it being a stop they have to tab past next time.
 */
export function RequestStatusChip({
  status,
  label,
  stale,
  sourceLine,
  progress,
  seasons,
  hint,
  innerRef,
}: {
  status: RequestWord;
  label?: string;
  /** How far a download has got. Only a Downloading chip says the number. */
  progress?: { percent: number; etaSeconds: number | null } | null;
  /** Which seasons were asked for; null is the whole series. */
  seasons?: number[] | null;
  /** The last refresh failed; the chip says so instead of showing a timestamp. */
  stale?: boolean;
  /** `On Plex` replaces the freshness line when a library already has it. */
  sourceLine?: string | null;
  /** What a waiting or refused chip says under itself, when there is nothing better. */
  hint?: string | null;
  innerRef?: React.Ref<HTMLParagraphElement>;
}) {
  const tone = toneFor(status);
  // The freshness line only earns space when the answer is stale: a timestamp
  // that a server and a browser both compute from their own clock is what the
  // hydration error in this page's history was made of, and "Checked 6 minutes
  // ago" under every row was noise on a list the eye scans.
  const word = label ?? requestLabel(status);
  const shown = status === "downloading" && progress ? `${word} · ${progress.percent}%` : word;
  const eta = status === "downloading" && progress ? etaLabel(progress.etaSeconds) : null;
  const subParts = [seasonScopeLabel(seasons), sourceLine, eta, hint].filter(
    (part): part is string => Boolean(part),
  );
  const sub = subParts.length > 0 ? subParts.join(" · ") : null;

  return (
    <div>
      <p
        ref={innerRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        data-request-status={status}
        className={`inline-flex h-8 items-center gap-2 rounded-full border px-3 text-xs font-medium focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-focus ${chipSurfaceFor(status)}`}
      >
        <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${TONE_MARKER[tone]}`} />
        <span className={`tabular-nums ${TONE_TEXT[tone]}`}>{shown}</span>
      </p>
      {sub ? <p className="mt-2 text-xs text-muted">{sub}</p> : null}
      {stale ? (
        <p className={sub ? "mt-1 text-xs text-muted" : "mt-2 text-xs text-muted"}>{STALE_FRESHNESS}</p>
      ) : null}
    </div>
  );
}