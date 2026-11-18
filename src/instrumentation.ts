/**
 * Runs once when the server process starts.
 *
 * The Node-only work lives in a separate module behind the runtime check, so
 * nothing Node-specific is pulled into an Edge bundle.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { onServerStart } = await import("./instrumentation.node");
  await onServerStart();
}