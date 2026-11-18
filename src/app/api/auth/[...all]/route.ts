import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/server/auth";

/**
 * Handlers are built per call so importing this module never touches the
 * environment or the database at build time.
 */
function handlers() {
  return toNextJsHandler(getAuth());
}

export function GET(request: Request) {
  return handlers().GET(request);
}

export function POST(request: Request) {
  return handlers().POST(request);
}