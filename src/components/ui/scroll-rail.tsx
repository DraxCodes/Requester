"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type RailState = {
  /** The row is wider than its scrollport, so there is somewhere to go. */
  scrollable: boolean;
  atStart: boolean;
  atEnd: boolean;
};

/**
 * A native horizontal scroller with a pair of desktop arrow controls.
 *
 * The rail itself stays the same native element the pages already had — same
 * `role="region"`, tab stop, snap and overflow — so keyboard arrow scrolling and
 * touch swipe keep working without this component. The arrows exist for the
 * pointer user who does not read a clipped card as “there is more”: they are the
 * one thing a native scroller does not advertise.
 *
 * They are hidden below `sm` because a phone already swipes, and showing them
 * would spend card width on a duplicate gesture. At the ends the matching arrow
 * disables and fades; the scrim only appears in the direction that still has
 * content, so a rail that fits (or has been scrolled to its end) never looks
 * broken.
 *
 * This is a client island only for measurement: the cards are still server
 * children passed through, and the page's URL remains the only state.
 */
export function ScrollRail({
  railId,
  label,
  labelledBy,
  className,
  children,
}: {
  /** Stable id for `data-rail` and the arrow's `aria-controls`. */
  railId: string;
  /** The heading's text, used in "Scroll <label> left/right". */
  label: string;
  /** The heading's id, so the region is named by the same heading a reader sees. */
  labelledBy: string;
  /** Spacing/margin classes the page used to put on the scroller itself. */
  className?: string;
  children: ReactNode;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const prevRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<RailState>({ scrollable: false, atStart: true, atEnd: true });

  const sync = useCallback(() => {
    const node = scrollerRef.current;
    if (!node) return;
    const max = node.scrollWidth - node.clientWidth;
    const next: RailState = {
      scrollable: max > 1,
      atStart: node.scrollLeft <= 1,
      atEnd: node.scrollLeft >= max - 1,
    };
    // If the focused arrow button is about to disable, hand focus to the
    // scroller itself before React disables it so keyboard focus is not lost.
    const active = typeof document === "undefined" ? null : document.activeElement;
    if (
      (next.atStart && active === prevRef.current) ||
      (next.atEnd && active === nextRef.current)
    ) {
      node.focus({ preventScroll: true });
    }
    // Scroll fires continuously; only re-render when an observable state moves.
    setState((previous) =>
      previous.scrollable === next.scrollable &&
      previous.atStart === next.atStart &&
      previous.atEnd === next.atEnd
        ? previous
        : next,
    );
  }, []);

  useEffect(() => {
    const node = scrollerRef.current;
    if (!node) return;

    sync();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    observer?.observe(node);
    // A lazy poster or a late font can widen the row without the viewport moving.
    if (node.firstElementChild) observer?.observe(node.firstElementChild);
    window.addEventListener("resize", sync);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [sync]);

  function scroll(direction: -1 | 1) {
    const node = scrollerRef.current;
    if (!node) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    // Leave a sliver of the next card visible: the destination should look like a
    // rail continuing, not a page that replaced its contents.
    const distance = Math.max(node.clientWidth - 64, 240);
    node.scrollBy({ left: direction * distance, behavior: reduceMotion ? "auto" : "smooth" });
  }

  const scrollerId = `rail-scroll-${railId}`;

  return (
    <div className="relative">
      <div
        ref={scrollerRef}
        id={scrollerId}
        role="region"
        aria-labelledby={labelledBy}
        tabIndex={state.scrollable ? 0 : undefined}
        data-rail={railId}
        onScroll={sync}
        className={cn(
          "-mx-1 snap-x snap-mandatory scroll-px-1 overflow-x-auto px-1 [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]",
          className,
        )}
      >
        {children}
      </div>

      {state.scrollable ? (
        <>
          <div
            aria-hidden="true"
            className={cn(
              // Stop above the caption band: the fade exists to soften artwork at
              // the edge, not to wash out a requestable title's name and meta.
              // `4.5rem` is the caption block at the `sm` card sizes (name up to
              // two lines, then one meta line, plus the list's vertical padding).
              "pointer-events-none absolute bottom-[4.5rem] left-0 top-0 z-0 hidden w-14 bg-gradient-to-r from-background via-background/70 to-transparent transition-opacity sm:block",
              state.atStart && "opacity-0",
            )}
          />
          <div
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute bottom-[4.5rem] right-0 top-0 z-0 hidden w-14 bg-gradient-to-l from-background via-background/70 to-transparent transition-opacity sm:block",
              state.atEnd && "opacity-0",
            )}
          />

          <button
            ref={prevRef}
            type="button"
            data-rail-prev={railId}
            aria-controls={scrollerId}
            aria-label={`Scroll ${label} left`}
            disabled={state.atStart}
            onClick={() => scroll(-1)}
            className="absolute left-2 top-[42%] z-10 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-foreground/15 bg-background/90 text-foreground shadow-lg backdrop-blur transition hover:border-foreground/25 hover:bg-elevated disabled:pointer-events-none disabled:opacity-0 sm:flex"
          >
            <Chevron direction="left" />
          </button>
          <button
            ref={nextRef}
            type="button"
            data-rail-next={railId}
            aria-controls={scrollerId}
            aria-label={`Scroll ${label} right`}
            disabled={state.atEnd}
            onClick={() => scroll(1)}
            className="absolute right-2 top-[42%] z-10 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-foreground/15 bg-background/90 text-foreground shadow-lg backdrop-blur transition hover:border-foreground/25 hover:bg-elevated disabled:pointer-events-none disabled:opacity-0 sm:flex"
          >
            <Chevron direction="right" />
          </button>
        </>
      ) : null}
    </div>
  );
}

function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5"
    >
      <path d={direction === "left" ? "m15 18-6-6 6-6" : "m9 18 6-6-6-6"} />
    </svg>
  );
}