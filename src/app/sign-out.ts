"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth";

export async function signOut() {
  try {
    await getAuth().api.signOut({ headers: await headers() });
  } catch {
    // A session that cannot be revoked is still not a session we honour.
  }
  redirect("/login");
}