"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth";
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

  // Sign the new admin in here, with the credentials they just chose, and land
  // them on the shelf. Bouncing to /login to retype the same password is a fourth
  // screen that proves nothing the shelf does not already show: a first name in
  // the header and an empty shelf waiting to be filled.
  try {
    await getAuth().api.signInEmail({
      body: { email: email.trim().toLowerCase(), password },
      headers: await headers(),
    });
  } catch {
    // The account exists either way; only the automatic sign-in failed. /login
    // finishes the job, and the operator never loses the account they created.
    redirect("/login");
  }

  redirect("/");
}