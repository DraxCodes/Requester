import "server-only";

/**
 * Node-only startup work: announce the first-run state, and generate (or rotate)
 * the setup token when the instance still needs one. Kept out of
 * `instrumentation.ts` so the Edge bundle never sees `process`.
 *
 * The banner is gated because an unconditional one is worse than silence: with
 * dev auto sign-in on, telling the operator to open /setup and paste a token is
 * an instruction that breaks the dev account.
 */
export async function onServerStart() {
  if (process.env.NODE_ENV === "test") return;

  try {
    const { announceBootstrapToken, ensureBootstrapToken, setupRequired } = await import(
      "@/server/auth/bootstrap"
    );
    const { devAutoLoginNotice, devAutoLoginRefusal } = await import("@/server/auth/dev-login");

    // Touch the database before anything else. This is the only boot-time check
    // there is, and it is what turns "have you run npm run db:migrate" into a
    // named cause instead of a generic error page — including in the dev mode
    // that returns early below.
    setupRequired();

    const notice = devAutoLoginNotice();
    if (notice) {
      process.stdout.write(`${notice}\n`);
      return;
    }

    const refusal = devAutoLoginRefusal();
    if (refusal) process.stderr.write(`${refusal}\n`);

    const token = ensureBootstrapToken();
    if (token) announceBootstrapToken(token);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(
      `[requester] Could not prepare the database. Have migrations run? Run \`npm run db:migrate\`. ${message}\n`,
    );
  }
}