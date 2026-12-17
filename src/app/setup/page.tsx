import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { setupRequired } from "@/server/auth/bootstrap";
import { devAutoLoginEnabled } from "@/server/auth/dev-login";
import { SetupForm } from "./setup-form";

export const dynamic = "force-dynamic";

export const metadata = { title: "Set up Requester" };

export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<{ done?: string }>;
}) {
  const params = await searchParams;

  // With auto sign-in on, this screen is a trap: no token is issued on boot, so
  // the form can only answer "Restart the container to generate one", and
  // creating an admin here takes the dev account's place. Send the browser to
  // the dev view instead of offering it.
  if (devAutoLoginEnabled()) redirect("/");

  const needsSetup = setupRequired();

  // Once an admin exists this route is gone, with one exception: `?done=1`, kept
  // for a browser that still holds the URL. The normal first run no longer passes
  // through it — setup signs the admin in and redirects to the shelf, which is the
  // proof that it worked. The card stays because a silent 404 mid-install looks
  // broken, and it is what the spec promises renders once.
  if (!needsSetup) {
    if (params.done !== "1") notFound();

    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6 py-16">
        <Card>
          <CardTitle as="h1">Setup complete</CardTitle>
          <CardDescription className="mt-2">
            Your admin account exists and this page is now closed.
          </CardDescription>
          <Link
            href="/"
            className="mt-6 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] bg-accent px-4 text-sm font-medium text-accent-foreground"
          >
            Open the shelf
          </Link>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6 py-16">
      <div className="mb-8">
        <p className="text-xs uppercase tracking-[0.25em] text-muted">Requester</p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">Set up your instance</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          One account, one time. After this, accounts are created from the admin panel.
        </p>
      </div>
      <Card>
        <SetupForm />
      </Card>
    </main>
  );
}