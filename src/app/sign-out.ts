"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth";

export async function signOut() {
  try {
    await getAuth().api.signOut({ headers: await headers() });
  } catch {
    // A session that cannot be revoked is still not a session we honour:
    // clear Better Auth cookies so the browser does not bounce back to /.
    const cookieStore = await cookies();
    for (const cookie of cookieStore.getAll()) {
      if (cookie.name.startsWith("better-auth.") || cookie.name.startsWith("__Secure-better-auth.")) {
        cookieStore.delete(cookie.name);
      }
    }
    cookieStore.delete("better-auth.session_token");
    cookieStore.delete("__Secure-better-auth.session_token");
  }
  redirect("/login");
}