"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * The header's page links, and the account menu.
 *
 * Client-side for two reasons: "which page am I on" is a property of the URL,
 * and a native disclosure element does not close on Escape by itself — the
 * platform opens and closes it, but it leaves focus on the summary only by
 * accident. Twenty lines of effect buy the one behaviour a menu owes a keyboard:
 * Escape closes it and puts you back on the control that opened it.
 *
 * There is deliberately no Browse item here. Adding one at 375 measured the
 * account name down to 22px — the clipping the task-3 gate had just closed — so
 * the way into browse is on the shelf itself (`(app)/page.tsx`), where it costs
 * the header nothing. See lane 1's spec, D1.
 *
 * The admin link's label is "Admin" while its routes are `/settings*`: the word
 * is shorter than "Settings" at 375, the width the header was measured at, and
 * the panel's H1 is "Administration". The path is the only place the old noun
 * remains; changing it would cost a redirect for no data.
 */
export function AdminNavLink() {
  const pathname = usePathname();
  const active = pathname === "/settings" || pathname.startsWith("/settings/");

  return (
    <Link
      href="/settings"
      aria-current={active ? "page" : undefined}
      className={`shrink-0 rounded px-1 text-sm underline-offset-4 hover:text-foreground hover:underline ${
        active
          ? "font-medium text-foreground underline decoration-accent decoration-2"
          : "text-muted"
      }`}
    >
      Admin
    </Link>
  );
}

/**
 * The identity element is the menu.
 *
 * A second header link costs the account name its width — at 375 a plain
 * `Requests` link took it to zero, and keeping `Sign out` beside a menu needed
 * 343 of 343 available px. With `Sign out` inside the menu the header needs 324
 * and the name keeps 112, so this is the only arrangement of the three that
 * fits a phone. The `span[title]` stays exactly where it was, at the same
 * measured width, so the legibility assertion still tests the same thing.
 */
export function AccountMenu({
  name,
  canSignOut,
  signOut,
}: {
  name: string;
  /** False with dev auto sign-in on: /login would send the browser straight back. */
  canSignOut: boolean;
  signOut: () => Promise<void>;
}) {
  const pathname = usePathname();
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;

    function close() {
      if (detailsRef.current) detailsRef.current.open = false;
    }

    function onPointerDown(event: PointerEvent) {
      if (detailsRef.current && !detailsRef.current.contains(event.target as Node)) close();
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
      // Back to the control that opened it, not the top of the document.
      summaryRef.current?.focus();
    }

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // The first name identifies the account on a shared phone; the whole name
  // stays on the element as its title and as the accessible name.
  const [firstName, ...restOfName] = name.trim().split(/\s+/);
  const rest = restOfName.join(" ");
  const onRequests = pathname === "/requests" || pathname.startsWith("/requests/");

  return (
    <details
      ref={detailsRef}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="relative shrink-0"
    >
      <summary
        ref={summaryRef}
        className="flex cursor-pointer list-none items-center gap-1 rounded px-1 py-1 text-xs font-medium text-muted transition-colors hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden"
      >
        <span
          title={name}
          className="min-w-0 max-w-[7rem] truncate text-xs font-medium text-muted sm:max-w-[16rem]"
        >
          <span aria-hidden="true">
            {firstName}
            {rest ? <span className="hidden sm:inline"> {rest}</span> : null}
          </span>
          <span className="sr-only">{name}</span>
        </span>
        <span aria-hidden="true" className="text-[0.6rem] leading-none">
          ▾
        </span>
      </summary>

      <div className="absolute right-0 top-full z-20 mt-2 w-44 rounded-[var(--radius)] border border-border bg-elevated p-1 shadow-lg">
        <Link
          href="/requests"
          aria-current={onRequests ? "page" : undefined}
          onClick={() => setOpen(false)}
          className={`block rounded px-3 py-2 text-sm underline-offset-4 hover:bg-background hover:text-foreground ${
            onRequests ? "font-medium text-foreground" : "text-muted"
          }`}
        >
          Requests
        </Link>
        {canSignOut ? (
          <form action={signOut}>
            <button
              type="submit"
              className="block w-full rounded px-3 py-2 text-left text-sm text-muted hover:bg-background hover:text-foreground"
            >
              Sign out
            </button>
          </form>
        ) : null}
      </div>
    </details>
  );
}