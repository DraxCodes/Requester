import { LOGIN_RATE_LIMIT_MESSAGE } from "./rate-limit";

/**
 * Turns a Better Auth failure into copy a person can act on.
 *
 * The case that matters is INVALID_ORIGIN. Better Auth rejects the sign-in POST
 * with 403 when the browser's origin is not in `trustedOrigins`, which is what
 * happens whenever the app is opened at an address `BASE_URL` does not name: an
 * IP, a LAN hostname, a Tailscale name, a second port. Reporting that as a
 * credential failure sends the operator looking for a wrong password that is
 * not wrong, so it gets its own message.
 *
 * Every other failure keeps one message on purpose, so the form cannot be used
 * to enumerate accounts.
 */
export function authErrorMessage(error: unknown): string {
  if (isInvalidOrigin(error)) {
    // Names the setting and points at the log rather than "use the usual URL":
    // the usual URL is exactly what was just rejected, so that advice strands
    // the one person this message exists for.
    return "This address is not allowed to sign in. Open the app at its usual address, or add this one to TRUSTED_ORIGINS — the server log names it.";
  }
  if (isRateLimited(error)) {
    return LOGIN_RATE_LIMIT_MESSAGE;
  }
  return "That email and password do not match.";
}

/** Reads the `code` Better Auth puts on an APIError body (`{ message, code }`). */
export function authErrorCode(error: unknown): string | undefined {
  const code = (error as { body?: { code?: unknown } } | null)?.body?.code;
  return typeof code === "string" ? code : undefined;
}

export function isInvalidOrigin(error: unknown): boolean {
  return authErrorCode(error) === "INVALID_ORIGIN";
}

export function isRateLimited(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return authErrorCode(error) === "TOO_MANY_REQUESTS" || status === 429;
}