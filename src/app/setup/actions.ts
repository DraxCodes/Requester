"use server";

import { redirect } from "next/navigation";
import { completeSetup } from "@/server/auth/bootstrap";

export type SetupState = {
  error: string;
  field?: "token" | "name" | "email" | "password";
  /** Echoed back so a mistyped token does not wipe what you just typed. Never the password. */
  values?: { token: string; name: string; email: string };
} | null;

export async function submitSetup(_previous: SetupState, formData: FormData): Promise<SetupState> {
  const token = String(formData.get("token") ?? "");
  const name = String(formData.get("name") ?? "");
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");

  const result = await completeSetup({ token, name, email, password });

  if (!result.ok) {
    return { error: result.error, field: result.field, values: { token, name, email } };
  }

  redirect("/setup?done=1");
}