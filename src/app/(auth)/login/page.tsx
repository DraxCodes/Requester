import { redirect } from "next/navigation";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { setupRequired } from "@/server/auth/bootstrap";
import { getSessionUser } from "@/server/auth/session";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export const metadata = { title: "Sign in" };

export default async function LoginPage() {
  if (setupRequired()) redirect("/setup");

  const current = await getSessionUser();
  if (current) redirect("/");

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-6 py-16">
      <div className="mb-8">
        <p className="text-xs uppercase tracking-[0.25em] text-muted">Requester</p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">Welcome back</h1>
        <p className="mt-2 text-sm text-muted">Sign in to see what is on the shelf.</p>
      </div>
      <Card>
        <CardTitle className="sr-only">Sign in</CardTitle>
        <CardDescription className="sr-only">
          Use the account an admin created for you.
        </CardDescription>
        <LoginForm />
      </Card>
    </main>
  );
}