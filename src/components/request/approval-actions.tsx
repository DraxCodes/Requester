"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  approvalClause,
  failureSentence,
  integrationFor,
  warningSentence,
  type RequestStateView,
} from "@/lib/request-copy";

/**
 * The admin's two buttons, and the one sentence that can stand between them.
 *
 * It is a client island for the same reason the chip is: a decision is a write,
 * and a page reload after every tap would lose the sentence explaining why the
 * first attempt stopped. Nothing here decides anything — the server does, and
 * this component only sends the word and renders the answer.
 *
 * The under-floor case reuses the asker's sentence verbatim. The admin is the
 * last person to see the number, so if approving now would take the disk under
 * the floor, they read the same words and confirm once.
 */
export function ApprovalActions({
  mediaType,
  tmdbId,
}: {
  mediaType: "movie" | "tv";
  tmdbId: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"approve" | "decline" | null>(null);
  const [warning, setWarning] = useState<RequestStateView["warning"]>(null);
  const [error, setError] = useState<string | null>(null);

  async function decide(intent: "approve" | "decline", confirm = false) {
    if (busy) return;
    setBusy(intent);
    setError(null);

    try {
      const response = await fetch("/api/request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mediaType, tmdbId, intent, confirm }),
      });

      if (!response.ok) {
        setError(
          intent === "approve"
            ? "Couldn’t approve it just now. Try again in a moment."
            : "Couldn’t decline it just now. Try again in a moment.",
        );
        return;
      }

      const next = (await response.json()) as RequestStateView;
      if (next.warning) {
        setWarning(next.warning);
        return;
      }

      const type = integrationFor(mediaType);
      const problem = next.blocked
        ? failureSentence(next.blocked, type, { isAdmin: true })
        : next.failure
          ? failureSentence(next.failure, type, { isAdmin: true })
          : null;
      if (problem) {
        setError(problem);
        return;
      }

      setWarning(null);
      router.refresh();
    } catch {
      setError("Couldn’t reach the server just now.");
    } finally {
      setBusy(null);
    }
  }

  if (warning) {
    return (
      <div className="mt-2" data-approval-warning>
        <p className="max-w-[52ch] text-sm leading-relaxed text-foreground">
          {warningSentence(warning)}
          {approvalClause(warning) ? ` ${approvalClause(warning)}` : ""}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => decide("approve", true)}
            disabled={busy !== null}
            className="inline-flex h-9 items-center rounded-[calc(var(--radius)-0.35rem)] bg-accent px-3 text-sm font-medium text-accent-foreground transition-colors hover:opacity-90 disabled:opacity-70"
          >
            {busy === "approve" ? "Approving…" : "Approve anyway"}
          </button>
          <button
            type="button"
            onClick={() => setWarning(null)}
            className="rounded text-sm text-muted underline underline-offset-4 hover:text-foreground"
          >
            Not now
          </button>
        </div>
        {error ? (
          <p role="alert" className="mt-2 text-sm leading-relaxed text-danger">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mt-2" data-approval-actions>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => decide("approve")}
          disabled={busy !== null}
          className="inline-flex h-9 items-center rounded-[calc(var(--radius)-0.35rem)] bg-accent px-3 text-sm font-medium text-accent-foreground transition-colors hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-70"
        >
          {busy === "approve" ? "Approving…" : "Approve"}
        </button>
        <button
          type="button"
          onClick={() => decide("decline")}
          disabled={busy !== null}
          className="inline-flex h-9 items-center rounded-[calc(var(--radius)-0.35rem)] border border-border px-3 text-sm font-medium text-foreground transition-colors hover:bg-elevated focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-70"
        >
          {busy === "decline" ? "Declining…" : "Decline"}
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm leading-relaxed text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}