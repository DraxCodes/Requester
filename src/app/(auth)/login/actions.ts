"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth";

export type LoginState = { error: string } | null;

export async function submitLogin(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) return { error: "Enter your email and password." };

  try {
    await getAuth().api.signInEmail({ body: { email, password }, headers: await headers() });
  } catch {
    // Deliberately one message for every failure: no account enumeration.
    return { error: "That email and password do not match." };
  }

  redirect("/");
}