"use client";

import { useEffect, useRef, useState } from "react";
import { integrationLabel } from "@/lib/integration";
import { availabilitySourcesLine } from "@/lib/library";
import {
  approvalClause,
  approxSize,
  DECLINED_HINT,
  failureSentence,
  integrationFor,
  PENDING_HINT,
  REQUEST_BUSY_LABEL,
  requestLabel,
  statusRank,
  warningSentence,
  type RequestStateView,
  type RequestWord,
} from "@/lib/request-copy";
import type { MediaType } from "@/server/metadata";
import { RequestButton, RequestStatusChip } from "./request-chip";

/**
 * The one island on a title page.
 *
 * It paints what the server already knows, revalidates once after paint, and
 * owns exactly one interaction: tap → POST → flip in place. No modal, no toast,
 * no confirm — the council's thesis is that the chip *is* the product and
 * everything behind it must be invisible.
 *
 * Two rules keep it honest:
 *
 * - A refresh can never walk the chip backwards. arr can lose a row (somebody
 *   deleted it there), but a word that goes *Ready to watch* → *On its way*
 *   while a person is looking reads as a bug. Only forward moves are applied;
 *   a person's own tap always wins.
 * - A tap is the only thing that writes. The mount-time revalidate asks
 *   `refresh`, and the route refuses to open a socket inside its own TTL, so a
 *   reload is cheap even when arr is not.
 */

type Props = {
  mediaType: MediaType;
  tmdbId: number;
  tvdbId: number | null;
  initial: RequestStateView;
  isAdmin: boolean;
  /** Where an admin finishes request setup. Absent until that page exists. */
  setupHref?: string | null;
  /** The list sets this false: twenty rows must not make twenty arr calls. */
  refreshOnMount?: boolean;
  /** `mt-6` on the title page; the list rows set their own spacing. */
  className?: string;
  /** Seasons to ask for. Absent or empty asks for the whole series. */
  seasons?: readonly number[];
};

export function RequestControl({
  mediaType,
  tmdbId,
  tvdbId,
  initial,
  isAdmin,
  setupHref = null,
  refreshOnMount = true,
  className = "mt-6",
  seasons,
}: Props) {
  const [state, setState] = useState<RequestStateView>(initial);
  const [busy, setBusy] = useState(false);
  // Two steps, no modal: the person who taps Cancel has to read what it does
  // once, in place, and can back out without touching anything else.
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  // Where a refusal lands the keyboard, so the sentence that stopped the ask is
  // read rather than skipped past.
  const warnRef = useRef<HTMLParagraphElement>(null);
  // Monotonic sequence bumped on every user action and prop sync so a late
  // mount-time probe/refresh cannot overwrite an active user tap.
  const actionSeqRef = useRef(0);

  const initialKey = JSON.stringify(initial);
  const lastInitialKey = useRef(initialKey);
  useEffect(() => {
    if (lastInitialKey.current === initialKey) return;
    lastInitialKey.current = initialKey;
    actionSeqRef.current += 1;
    setState(initial);
    setConfirmingCancel(false);
    setRequestError(null);
  }, [initial, initialKey]);

  async function send(
    intent: "request" | "refresh" | "probe" | "cancel",
    override: { confirm?: boolean; qualityProfileId?: number } = {},
  ): Promise<RequestStateView | null> {
    const effectiveSeasons =
      seasons && seasons.length > 0
        ? seasons
        : state.seasons && state.seasons.length > 0
          ? state.seasons
          : undefined;
    try {
      const response = await fetch("/api/request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mediaType,
          tmdbId,
          tvdbId,
          intent,
          seasons: effectiveSeasons,
          ...override,
        }),
      });
      if (!response.ok) return null;
      return (await response.json()) as RequestStateView;
    } catch {
      return null;
    }
  }

  // One revalidate after paint. A row the server already has is refreshed
  // inside its TTL; a title with no row at all is *probed* once, because arr
  // may already track it and the person should not have to tap to find out.
  // Terminal / waiting statuses skip mount-time refresh.
  useEffect(() => {
    if (!refreshOnMount) return;
    let cancelled = false;
    const seq = actionSeqRef.current;

    if (initial.status === "none") {
      if (initial.blocked) return;

      void send("probe").then((next) => {
        if (cancelled || !next || actionSeqRef.current !== seq) return;
        // Only a positive finding moves the chip. A negative probe returns
        // `none`, and a failed one stays silent: the Ask button is still true.
        if (next.status !== "none" && statusRank(next.status) > statusRank("none")) setState(next);
      });

      return () => {
        cancelled = true;
      };
    }

    if (
      initial.status === "cancelled" ||
      initial.status === "declined" ||
      initial.status === "failed" ||
      initial.status === "pending"
    ) {
      return;
    }

    void send("refresh").then((next) => {
      if (cancelled || !next || actionSeqRef.current !== seq) return;
      setState((current) => (statusRank(next.status) >= statusRank(current.status) ? next : current));
    });

    return () => {
      cancelled = true;
    };
    // Mount-only on purpose: re-running on every render would be a poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function ask(override: { confirm?: boolean; qualityProfileId?: number } = {}) {
    if (busy) return;
    actionSeqRef.current += 1;
    setBusy(true);
    setRequestError(null);

    const next = await send("request", override);
    if (next) {
      setState(next);
      // Land the keyboard user on the answer rather than on the document body:
      // on a refusal that is the sentence that explains it, otherwise the chip.
      // Both are `tabIndex={-1}`, so they are focusable once and not new stops.
      requestAnimationFrame(() => (warnRef.current ?? statusRef.current)?.focus());
    } else {
      setRequestError("Couldn’t send that request just now. Try again in a moment.");
    }
    setBusy(false);
  }

  const type = integrationFor(mediaType);
  const blockedSentence = state.blocked ? failureSentence(state.blocked, type, { isAdmin }) : null;
  const failureText = state.failure ? failureSentence(state.failure, type, { isAdmin }) : null;

  async function cancel() {
    if (busy) return;
    actionSeqRef.current += 1;
    setBusy(true);
    setRequestError(null);
    const next = await send("cancel");
    if (next) {
      setState(next);
    } else {
      setRequestError("Couldn’t cancel that request just now. Try again in a moment.");
    }
    setConfirmingCancel(false);
    setBusy(false);
  }

  // Ask, retry, or nothing left to do.
  const retry = state.status === "failed" || (state.status === "none" && state.failure !== null);
  // A withdrawal or a refusal is undoable: the chip goes back to offering the ask.
  const withdrawn = state.status === "cancelled" || state.status === "declined";
  const interactive = !state.blocked && (state.status === "none" || retry || withdrawn);
  // Only the requester or an admin may cancel/withdraw an asked request still waiting or in flight.
  const canCancel =
    !state.blocked &&
    Boolean(state.canCancel) &&
    (state.status === "pending" || state.status === "requested" || state.status === "downloading");

  // The chip only shows a word arr proved. `failed` reads as still-requested —
  // the sentence below carries the failure — so the box never claims either a
  // success nobody confirmed or a non-state the server never sent.
  const chipStatus: RequestWord =
    state.status === "ready" ||
    state.status === "downloading" ||
    state.status === "inArr" ||
    state.status === "cancelled" ||
    state.status === "pending" ||
    state.status === "declined"
      ? state.status
      : "requested";

  return (
    <div className={className} data-request-control="">
      {state.warning ? (
        <div data-request-warning="">
          <p
            ref={warnRef}
            tabIndex={-1}
            role="status"
            aria-live="polite"
            className="max-w-[46ch] text-sm leading-relaxed text-foreground focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-focus"
          >
            {warningSentence(state.warning)}
            {approvalClause(state.warning) ? ` ${approvalClause(state.warning)}` : ""}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <RequestButton onClick={() => ask({ confirm: true })} busy={busy}>
              {busy
                ? REQUEST_BUSY_LABEL
                : state.warning.needsApproval
                  ? "Ask anyway — needs approval"
                  : "Ask anyway"}
            </RequestButton>
            {state.warning.lessers.map((lesser) => (
              <button
                key={lesser.qualityProfileId}
                type="button"
                onClick={() => ask({ qualityProfileId: lesser.qualityProfileId })}
                disabled={busy}
                className="inline-flex h-10 items-center gap-2 rounded-[calc(var(--radius)-0.25rem)] border border-border bg-elevated px-4 text-sm font-medium text-foreground transition-colors hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-70"
              >
                {lesser.name}
                <span className="tabular-nums text-muted">{approxSize(lesser.estimateBytes)}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => setState((current) => ({ ...current, warning: null }))}
              className="rounded text-sm text-muted underline underline-offset-4 hover:text-foreground"
            >
              Not now
            </button>
          </div>
        </div>
      ) : interactive ? (
        <div className="flex flex-wrap items-center gap-3">
          <RequestButton onClick={() => ask()} busy={busy}>
            {busy
              ? REQUEST_BUSY_LABEL
              : withdrawn
                ? "Ask for it again"
                : requestLabel(retry && state.status === "none" ? "failed" : state.status)}
          </RequestButton>
          {state.status === "cancelled" ? (
            <span className="text-xs text-muted">{requestLabel("cancelled")}</span>
          ) : state.status === "declined" ? (
            <span className="text-xs text-muted">
              {requestLabel("declined")} · {DECLINED_HINT}
            </span>
          ) : null}
        </div>
      ) : state.blocked ? (
        <p className="text-sm text-muted">Requests aren’t set up yet.</p>
      ) : (
        <RequestStatusChip
          status={chipStatus}
          label={state.status === "inArr" ? requestLabel("inArr", type) : undefined}
          stale={state.stale}
          progress={state.progress}
          seasons={state.seasons}
          sourceLine={availabilitySourcesLine(state.sources)}
          hint={state.status === "pending" ? PENDING_HINT : state.status === "declined" ? DECLINED_HINT : null}
          innerRef={statusRef}
        />
      )}

      {canCancel ? (
        confirmingCancel ? (
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="text-muted">
              {state.status === "pending"
                ? "Withdraw this request before an admin reviews it?"
                : `Stop tracking it in ${integrationLabel(type)}? Anything already downloaded stays on disk.`}
            </span>
            <button
              type="button"
              onClick={cancel}
              disabled={busy}
              className="rounded font-medium text-danger underline underline-offset-4 hover:no-underline disabled:opacity-70"
            >
              Yes, cancel it
            </button>
            <button
              type="button"
              onClick={() => setConfirmingCancel(false)}
              className="rounded text-muted underline underline-offset-4 hover:text-foreground"
            >
              Keep it
            </button>
          </p>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmingCancel(true)}
            className="mt-2 rounded text-xs text-muted underline underline-offset-4 hover:text-foreground"
          >
            Cancel request
          </button>
        )
      ) : null}

      {requestError ? (
        <p role="alert" className="mt-2 max-w-[52ch] text-sm leading-relaxed text-danger">
          {requestError}
        </p>
      ) : null}

      {/* One sentence, in one place: the copy module writes it, both surfaces read it. */}
      {blockedSentence ? (
        <p className="mt-2 max-w-[46ch] text-sm leading-relaxed text-muted">
          {blockedSentence}
          {state.blocked === "unset" && isAdmin && setupHref ? (
            <>
              {" "}
              <a href={setupHref} className="rounded text-foreground underline underline-offset-4 hover:text-accent">
                Finish setup
              </a>
            </>
          ) : null}
        </p>
      ) : failureText ? (
        <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-muted">{failureText}</p>
      ) : null}
    </div>
  );
}