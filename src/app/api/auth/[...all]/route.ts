import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/server/auth";

/**
 * Handlers are built per call so importing this module never touches the
 * environment or the database at build time.
 */
function handlers() {
  return toNextJsHandler(getAuth());
}

/**
 * Block Better Auth's raw `/api/auth/admin/*` HTTP endpoints so callers cannot
 * bypass our server-side self-protection and last-admin guardrails in
 * `src/server/auth/users.ts`. Server-side `getAuth().api.*` calls stay
 * unaffected.
 */
function isBlockedAdminRequest(request: Request): boolean {
  let pathname = new URL(request.url).pathname;
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    return true;
  }
  const normalized = pathname.replace(/\/+/g, "/").toLowerCase();
  return normalized === "/api/auth/admin" || normalized.startsWith("/api/auth/admin/");
}

export function GET(request: Request) {
  if (isBlockedAdminRequest(request)) {
    return new Response("Not found", { status: 404 });
  }
  return handlers().GET(request);
}

export function POST(request: Request) {
  if (isBlockedAdminRequest(request)) {
    return new Response("Not found", { status: 404 });
  }
  return handlers().POST(request);
}