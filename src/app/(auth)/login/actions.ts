"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth";
import { authErrorMessage, isInvalidOrigin } from "@/server/auth/errors";
import {
  checkAndRecordLoginAttempt,
  clientIpFromHeaders,
  LOGIN_RATE_LIMIT_MESSAGE,
  safeLoginNext,
} from "@/server/auth/rate-limit";

export type LoginState = { error: string } | null;

export async function submitLogin(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const next = safeLoginNext(formData.get("next"));

  if (!email || !password) return { error: "Enter your email and password." };

  const requestHeaders = await headers();
  const ip = clientIpFromHeaders(requestHeaders);
  if (!checkAndRecordLoginAttempt({ ip, email })) {
    return { error: LOGIN_RATE_LIMIT_MESSAGE };
  }

  try {
    await getAuth().api.signInEmail({ body: { email, password }, headers: requestHeaders });
  } catch (error) {
    // The operator needs the technical half of this, the person signing in only
    // needs to know the address is the problem. Log the origin, never the
    // password or the matching account. The Origin header is whatever the client
    // sent, so it is truncated and stripped of newlines before it reaches a log.
    if (isInvalidOrigin(error)) {
      const origin = (requestHeaders.get("origin") ?? "unknown origin")
        .slice(0, 200)
        .replace(/[\r\n]/g, "");
      console.warn(
        `[requester] sign-in rejected: origin ${origin} is not in TRUSTED_ORIGINS. ` +
          "Add it to .env and restart, or open the app at BASE_URL.",
      );
    }
    return { error: authErrorMessage(error) };
  }

  redirect(next);
}