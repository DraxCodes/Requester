import { cn } from "@/lib/utils";

/**
 * The pill every browse chip wears: the kind filter, the genre menu and the
 * order switch. One function because three copies of this twine had already
 * started to drift, and an active chip that looks different depending on which
 * control it belongs to reads as a different kind of control.
 */
export function chipClass(active: boolean): string {
  return cn(
    "inline-flex h-8 items-center rounded-full border px-3.5 text-sm transition-colors",
    active
      ? "border-transparent bg-accent font-medium text-accent-foreground hover:opacity-90"
      : "border-border text-muted hover:border-muted hover:text-foreground",
  );
}