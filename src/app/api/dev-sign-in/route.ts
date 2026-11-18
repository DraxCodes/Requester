import { NextResponse } from "next/server";
import { getAuth } from "@/server/auth";
import { createUserByAdmin, setupRequired } from "@/server/auth/bootstrap";
import { DEV_ACCOUNT, devAutoLoginEnabled } from "@/server/auth/dev-login";
import { loadEnv } from "@/server/env";

export const dynamic = "force-dynamic";

/**
 * Signs the browser in as the local dev admin, so opening the dev server lands
 * on the app instead of on a setup token.
 *
 * This is an auth bypass by construction, and it is safe only because of the
 * gate on its first line: not development, not opted in, or a database that is
 * not provably the dev one, and this route is a 404. It lives under `api/`
 * rather than its own top-level directory so the guard test's route-directory
 * allowlist stays tight.
 *
 * Both failure paths redirect to `/login?devFailed=<cause>`, not plain `/login`.
 * The login page bounces back here whenever the feature is on, so a bare
 * `/login` would loop until the browser gave up; the flag is what tells that
 * page to render its explanation instead. The cause is in the value because the
 * two failures need different next steps: `create` means the account could not
 * be added, `signin` means it exists but the password was rejected.
 *
 * The origin handed to Better Auth is `BASE_URL`, not the request's `Host` or
 * `Referer`. A browser navigation may send neither, and trusting the incoming
 * header here would let a caller choose its own origin. The route's own gate is
 * the real access control; the origin check must not be a second, weaker one.
 */
/**
 * One line to the server log, sanitised. The detail comes from Better Auth and
 * from SQLite, so it is truncated and stripped of line breaks: it is data, and
 * it is being written to a terminal.
 */
function logDevFailure(what: string, detail: unknown) {
  const text = String(detail ?? "").replace(/[\r\n]+/g, " ").slice(0, 200);
  process.stderr.write(`[requester] dev sign-in: ${what}${text ? `: ${text}` : ""}\n`);
}

export async function GET() {
  if (!devAutoLoginEnabled()) {
    return new NextResponse("Not found", { status: 404 });
  }

  if (setupRequired()) {
    const created = await createUserByAdmin({ ...DEV_ACCOUNT });
    if (!created.ok) {
      // Name the cause on the server and carry it to the screen. The two failures
      // here have different fixes, so one flag cannot describe both.
      logDevFailure("could not create the dev account", created.error);
      return NextResponse.redirect(new URL("/login?devFailed=create", loadEnv().baseUrl));
    }
  }

  const signIn = await getAuth().api.signInEmail({
    body: { email: DEV_ACCOUNT.email, password: DEV_ACCOUNT.password },
    headers: new Headers({ origin: loadEnv().baseUrl }),
    asResponse: true,
  });

  if (!signIn.ok) {
    // Wrong credentials for an existing dev database: let the operator sign in
    // with whatever account it actually holds rather than looping back here.
    logDevFailure("dev sign-in rejected", `status ${signIn.status}`);
    return NextResponse.redirect(new URL("/login?devFailed=signin", loadEnv().baseUrl));
  }

  // Redirect to BASE_URL, not to the request's own URL: with `-H 0.0.0.0` Next
  // builds the request URL from the bind address, and a browser sent to
  // http://0.0.0.0:3001 would not arrive.
  const response = NextResponse.redirect(new URL("/", loadEnv().baseUrl));
  const seen = new Set<string>();
  for (const cookie of signIn.headers.getSetCookie()) {
    const name = cookie.slice(0, cookie.indexOf("="));
    if (seen.has(name)) continue;
    seen.add(name);
    response.headers.append("set-cookie", cookie);
  }
  return response;
}