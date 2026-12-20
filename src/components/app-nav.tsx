"use client";

import { useEffect, useRef, useState, type FocusEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

function navLinkClass(active: boolean, extra?: string): string {
  return `shrink-0 rounded px-1 text-sm underline-offset-4 hover:text-foreground hover:underline ${
    active
      ? "font-medium text-foreground underline decoration-accent decoration-2"
      : "text-muted"
  }${extra ? ` ${extra}` : ""}`;
}

/**
 * Primary navigation links shown directly in the header at `sm:` and above,
 * where there is ample room beside the wordmark and account menu. Narrow
 * mobile screens use `MobileBottomNav` so primary routes stay one tap away.
 */
export function HeaderNavLinks() {
  const pathname = usePathname();
  const onBrowse = pathname === "/browse" || pathname.startsWith("/browse/");
  const onRequests = pathname === "/requests" || pathname.startsWith("/requests/");

  return (
    <>
      <Link
        href="/browse"
        aria-current={onBrowse ? "page" : undefined}
        className={navLinkClass(onBrowse, "hidden sm:inline")}
      >
        Browse
      </Link>
      <Link
        href="/requests"
        aria-current={onRequests ? "page" : undefined}
        className={navLinkClass(onRequests, "hidden sm:inline")}
      >
        Requests
      </Link>
    </>
  );
}

/**
 * Fixed bottom tab bar for narrow mobile viewports (`< sm`), keeping Shelf,
 * Browse, and Requests directly visible and tappable without hiding them
 * inside the account dropdown.
 */
export function MobileBottomNav() {
  const pathname = usePathname();
  const onShelf = pathname === "/";
  const onBrowse = pathname === "/browse" || pathname.startsWith("/browse/");
  const onRequests = pathname === "/requests" || pathname.startsWith("/requests/");

  const tabs = [
    {
      href: "/",
      label: "Shelf",
      active: onShelf,
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-5 w-5">
          <path d="M3 10.5 12 3l9 7.5" />
          <path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" />
          <path d="M9.5 21v-6.5h5V21" />
        </svg>
      ),
    },
    {
      href: "/browse",
      label: "Browse",
      active: onBrowse,
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-5 w-5">
          <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
          <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
          <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
          <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
        </svg>
      ),
    },
    {
      href: "/requests",
      label: "Requests",
      active: onRequests,
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-5 w-5">
          <path d="M9 6h11" />
          <path d="M9 12h11" />
          <path d="M9 18h11" />
          <circle cx="4.5" cy="6" r="1" fill="currentColor" stroke="none" />
          <circle cx="4.5" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="4.5" cy="18" r="1" fill="currentColor" stroke="none" />
        </svg>
      ),
    },
  ];

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden"
    >
      <ul role="list" className="mx-auto grid h-14 max-w-md grid-cols-3">
        {tabs.map((tab) => (
          <li key={tab.href} className="min-w-0">
            <Link
              href={tab.href}
              aria-current={tab.active ? "page" : undefined}
              className={`relative flex h-full w-full flex-col items-center justify-center gap-0.5 px-2 text-[11px] transition-colors ${
                tab.active
                  ? "font-semibold text-accent"
                  : "font-medium text-muted hover:text-foreground"
              }`}
            >
              {tab.active ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-accent"
                />
              ) : null}
              {tab.icon}
              <span className="truncate">{tab.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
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
      className={navLinkClass(active)}
    >
      Admin
    </Link>
  );
}

/**
 * The identity element is the menu.
 *
 * A second header link costs the account name its width at 375, so mobile
 * screens reach Browse, Requests and Sign out through this menu while `sm:`+
 * headers also expose Browse and Requests directly. Closes on Escape, pointer
 * outside, focus-out, and route changes.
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

  // Close the menu whenever navigation lands on a new route.
  useEffect(() => {
    if (detailsRef.current) detailsRef.current.open = false;
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;

    function close() {
      if (detailsRef.current) detailsRef.current.open = false;
      setOpen(false);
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

  function handleBlur(event: FocusEvent<HTMLDetailsElement>) {
    const next = event.relatedTarget as Node | null;
    if (open && !detailsRef.current?.contains(next)) {
      if (detailsRef.current) detailsRef.current.open = false;
      setOpen(false);
    }
  }

  // The first name identifies the account on a shared phone; the whole name
  // stays on the element as its title and as the accessible name.
  const [firstName, ...restOfName] = name.trim().split(/\s+/);
  const rest = restOfName.join(" ");
  const onBrowse = pathname === "/browse" || pathname.startsWith("/browse/");
  const onRequests = pathname === "/requests" || pathname.startsWith("/requests/");

  return (
    <details
      ref={detailsRef}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onBlur={handleBlur}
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
          href="/browse"
          aria-current={onBrowse ? "page" : undefined}
          onClick={() => setOpen(false)}
          className={`block rounded px-3 py-2 text-sm underline-offset-4 hover:bg-background hover:text-foreground ${
            onBrowse ? "font-medium text-foreground" : "text-muted"
          }`}
        >
          Browse
        </Link>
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