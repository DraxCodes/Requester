import { redirect } from "next/navigation";
import { setupRequired } from "@/server/auth/bootstrap";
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
  if (setupRequired()) redirect("/setup");

  const current = await requireUser();

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 border-b border-border bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between px-6">
          <span className="text-sm font-semibold uppercase tracking-[0.25em] text-foreground">Requester</span>
          <div className="flex items-center gap-4">
            <span className="hidden max-w-[16rem] truncate text-sm text-muted sm:inline">{current.name}</span>
            <form action={signOut}>
              <button
                type="submit"
                className="rounded text-sm text-muted underline-offset-4 hover:text-foreground hover:underline"
              >
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}