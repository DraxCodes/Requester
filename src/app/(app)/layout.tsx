import { redirect } from "next/navigation";
import Link from "next/link";
import { SettingsNavLink } from "@/components/app-nav";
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
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // With auto sign-in on, the dev view never has an unconfigured state to show:
  // the sign-in route creates the admin on its way past.
  const autoSignIn = devAutoLoginEnabled();
  if (setupRequired() && !autoSignIn) redirect("/setup");

  const current = await requireUser();

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 border-b border-border bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          {/* The wordmark is the way home from every screen, including the ones
              that have no other exit of their own. */}
          <Link
            href="/"
            className="shrink-0 rounded text-sm font-semibold uppercase tracking-[0.2em] text-foreground sm:tracking-[0.25em]"
          >
            Requester
          </Link>
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            {current.role === "admin" ? <SettingsNavLink /> : null}
            {/* Always present, never just at sm+: on a shared phone the reader
                has to know whose account is open. */}
            <span
              title={current.name}
              className="max-w-[6.5rem] truncate text-sm text-muted sm:max-w-[16rem]"
            >
              {current.name}
            </span>
            {/* Not rendered at all with auto sign-in on: /login would send the browser
                straight back here, so the control would silently undo itself. */}
            {autoSignIn ? null : (
              <form action={signOut} className="shrink-0">
                <button
                  type="submit"
                  className="inline-flex h-10 items-center rounded px-1 text-sm text-muted underline-offset-4 hover:text-foreground hover:underline"
                >
                  Sign out
                </button>
              </form>
            )}
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}