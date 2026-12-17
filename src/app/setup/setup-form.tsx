"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { submitSetup, type SetupState } from "./actions";

const initial: SetupState = null;

export function SetupForm() {
  const [state, action, pending] = useActionState(submitSetup, initial);

  return (
    <form action={action} className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="token">Setup token</Label>
        <Input
          id="token"
          name="token"
          autoComplete="off"
          spellCheck={false}
          required
          defaultValue={state?.values?.token ?? ""}
          aria-invalid={state?.field === "token" || undefined}
          aria-describedby="token-hint"
        />
        <p id="token-hint" className="text-xs text-muted">
          Docker: <code className="text-foreground">docker compose logs requester</code>. It rotates on
          restart until you finish.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="name">Your name</Label>
        <Input
          id="name"
          name="name"
          autoComplete="name"
          required
          defaultValue={state?.values?.name ?? ""}
          aria-invalid={state?.field === "name" || undefined}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          required
          defaultValue={state?.values?.email ?? ""}
          aria-invalid={state?.field === "email" || undefined}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
          aria-invalid={state?.field === "password" || undefined}
          aria-describedby="password-hint"
        />
        <p id="password-hint" className="text-xs text-muted">
          At least 10 characters. It is hashed, never readable by anyone.
        </p>
      </div>

      {state?.error ? (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      ) : null}

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? "Creating your account" : "Create the admin account"}
      </Button>
    </form>
  );
}