import "server-only";

/**
 * Node-only startup work: generate (or rotate) the setup token and print it.
 * Kept out of `instrumentation.ts` so the Edge bundle never sees `process`.
 */
export async function onServerStart() {
  if (process.env.NODE_ENV === "test") return;

  try {
    const { announceBootstrapToken, ensureBootstrapToken } = await import("@/server/auth/bootstrap");
    const token = ensureBootstrapToken();
    if (token) announceBootstrapToken(token);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(
      `[requester] Could not prepare the database. Have migrations run? Run \`npm run db:migrate\`. ${message}\n`,
    );
  }
}