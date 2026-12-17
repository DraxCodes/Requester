"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { cn } from "@/lib/utils";

/**
 * Same-URL retry control.
 *
 * A `<Link>` to the current URL is a no-op in Next.js App Router, so a retry
 * button on an error card or stale notice has to call `router.refresh()`
 * instead. Wrapped in `useTransition` so the label changes in place while the
 * server re-renders and double-taps are ignored.
 */
export function RetryButton({
  label = "Try again",
  busyLabel = "Trying again…",
  variant = "button",
  className,
}: {
  label?: string;
  busyLabel?: string;
  variant?: "button" | "inline";
  className?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={pending}
      aria-busy={pending || undefined}
      onClick={() => startTransition(() => router.refresh())}
      className={cn(
        variant === "inline"
          ? "cursor-pointer rounded font-medium text-foreground underline underline-offset-4 hover:text-accent disabled:cursor-default disabled:opacity-70"
          : "inline-flex h-10 cursor-pointer items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-90",
        className,
      )}
    >
      {pending ? busyLabel : label}
    </button>
  );
}
