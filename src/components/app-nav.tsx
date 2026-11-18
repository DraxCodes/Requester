"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * The header's page links.
 *
 * Client-side for one reason: "which page am I on" is a property of the URL, and
 * the layout that renders this is a server component. The brand wordmark stays in
 * the layout as a plain link, so a page can never render without a way home.
 */
export function SettingsNavLink() {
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
      Settings
    </Link>
  );
}