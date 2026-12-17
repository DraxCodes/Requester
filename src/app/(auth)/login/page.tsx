import { redirect } from "next/navigation";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { setupRequired } from "@/server/auth/bootstrap";
import { DEV_ACCOUNT, devAutoLoginEnabled } from "@/server/auth/dev-login";
import { safeLoginNext } from "@/server/auth/rate-limit";
import { getSessionUser } from "@/server/auth/session";
import { loadEnv } from "@/server/env";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ devFailed?: string; next?: string | string[] }>;
}) {
  const { devFailed, next } = await searchParams;
  const safeNext = safeLoginNext(next);
  const autoSignIn = devAutoLoginEnabled();

  // Checked before setupRequired: on the dev view an empty database is expected,
  // and the point is to walk past both screens. `devFailed` is the exception. The
  // sign-in route sends us here when it could not sign in, and both other
  // redirects would send the browser straight back: `/api/dev-sign-in` would
  // re-run the failure, and `/setup` now redirects to `/`, which calls the route
  // again. Without this the create-failure card is unreachable and the browser
  // loops until it gives up, which is exactly what it did.
  const showingDevFailure = autoSignIn && Boolean(devFailed);
  if (autoSignIn && !devFailed) redirect("/api/dev-sign-in");
  if (setupRequired() && !showingDevFailure) redirect("/setup");

  const current = await getSessionUser();
  if (current) redirect(safeNext);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-6 py-16">
      <div className="mb-8">
        <p className="text-xs uppercase tracking-[0.25em] text-muted">Requester</p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">Welcome back</h1>
        <p className="mt-2 text-sm text-muted">Sign in to see what is on the shelf.</p>
      </div>
      {autoSignIn && devFailed ? (
        <Card className="mb-4" role="status">
          <p className="text-sm font-semibold text-foreground">
            {devFailed === "create"
              ? "Could not create the dev account"
              : "Automatic dev sign-in did not complete"}
          </p>
          <CardDescription className="mt-2">
            {devFailed === "create" ? (
              <>
                The dev server could not add its own account to this database, and the reason is in the
                server log. Stop the dev server, delete{" "}
                <code className="text-foreground">{loadEnv().databasePath}</code>, and start it again —
                that recreates the dev admin ({DEV_ACCOUNT.email}). Deleting the file while the server
                runs changes nothing, because SQLite holds the handle open.
              </>
            ) : (
              <>
                The dev server could not sign in with its own account. Usually that means this
                database already holds a different one; the reason and the status are in the server
                log. Sign in below with whatever account it holds, or stop the dev server, delete{" "}
                <code className="text-foreground">{loadEnv().databasePath}</code>, and start it again to
                recreate the dev admin ({DEV_ACCOUNT.email}). Deleting the file while the server runs
                changes nothing, because SQLite holds the handle open.
              </>
            )}
          </CardDescription>
        </Card>
      ) : null}
      <Card>
        <CardTitle className="sr-only">Sign in</CardTitle>
        <CardDescription className="sr-only">
          Use the account an admin created for you.
        </CardDescription>
        <LoginForm next={safeNext} />
      </Card>
    </main>
  );
}