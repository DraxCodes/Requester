"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Re-render the list while something is still in flight.
 *
 * The requests page is server-rendered and the reconcile it runs is throttled,
 * so without this the page is a photograph: a film that finished downloading
 * keeps saying "On its way" until somebody reloads it by hand. That is a
 * turnaround problem, not a data problem, and the cure is one timer.
 *
 * `router.refresh()` re-renders the server component and patches the tree; it
 * does not remount the page or lose scroll position. The timer is skipped while
 * the tab is hidden, because a background tab has nobody looking at it and this
 * app owns the disk it writes to.
 */
export function LiveRefresh({ active, intervalMs = 45_000 }: { active: boolean; intervalMs?: number }) {
  const router = useRouter();

  useEffect(() => {
    if (!active) return;

    const tick = () => {
      if (document.visibilityState === "visible") router.refresh();
    };

    const id = setInterval(tick, intervalMs);
    // A tab that was hidden through a whole download should catch up on return.
    const onVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, intervalMs, router]);

  // A marker rather than null, so the page can be asserted from the outside:
  // every other behaviour in this app is checkable as a data attribute, and a
  // timer nobody can see is the one thing that would ship unverified.
  return <span hidden data-live-refresh={active ? "on" : "off"} data-live-refresh-ms={intervalMs} />;
}