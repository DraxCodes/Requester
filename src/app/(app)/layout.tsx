import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { AccountMenu, AdminNavLink, HeaderNavLinks, MobileBottomNav } from "@/components/app-nav";
import type { ThemePreference } from "@/components/theme-toggle";
import { setupRequired } from "@/server/auth/bootstrap";
import { devAutoLoginEnabled } from "@/server/auth/dev-login";
import { requireUser } from "@/server/auth/session";
import { signOut } from "@/app/sign-out";

export const dynamic = "force-dynamic";

/**
 * The single auth guard for every protected route.
 *
 * Anything added beneath this layout is authenticated by construction, which is
 * the only version of this that survives six months of features. Per-route
 * checks are forbidden as a substitute, and a test fails if a page lands under
 * (app) without this layout above it.
 */
function parseTheme(raw: string | undefined): ThemePreference {
  return raw === "light" || raw === "system" ? raw : "dark";
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // With auto sign-in on, the dev view never has an unconfigured state to show:
  // the sign-in route creates the admin on its way past.
  const autoSignIn = devAutoLoginEnabled();
  if (setupRequired() && !autoSignIn) redirect("/setup");

  const [current, cookieStore] = await Promise.all([requireUser(), cookies()]);
  const initialTheme = parseTheme(cookieStore.get("requester-theme")?.value);
  // "Alexandra Whitmore" measures 111px at text-xs and needs 129px at text-sm,
  // against 77px of room beside Admin and Sign out at 375 — which is why the
  // old header clipped it to "Alexandra …". The first name is what identifies the
  // account on a shared phone; the whole name stays on the element as its title
  // and as the accessible name, so nothing is lost to a screen reader.
  //
  // The identity is the account menu, and Sign out lives inside it: a plain
  // `Requests` link beside the name took its width to zero at 375, and three
  // header controls needed all 343 available px. This arrangement needs 324 and
  // leaves the name 112 (lane 2, §3).

  return (
    <div className="min-h-dvh pb-[calc(3.5rem+env(safe-area-inset-bottom))] sm:pb-0">
      <header className="sticky top-0 z-10 border-b border-border bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          {/* The wordmark is the way home from every screen, including the ones
              that have no other exit of their own. */}
          <Link
            href="/"
            className="shrink-0 rounded text-sm font-semibold uppercase tracking-[0.2em] text-foreground transition-colors hover:text-muted sm:tracking-[0.25em]"
          >
            Requester
          </Link>
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <HeaderNavLinks />
            {current.role === "admin" ? <AdminNavLink /> : null}
            {/* Identity, not a third control competing with Admin: always
                present, never just at sm+: on a shared phone the reader has to
                know whose account is open. */}
            <AccountMenu
              name={current.name}
              canSignOut={!autoSignIn}
              initialTheme={initialTheme}
              signOut={signOut}
            />
          </div>
        </div>
      </header>
      {children}
      <MobileBottomNav />
    </div>
  );
}