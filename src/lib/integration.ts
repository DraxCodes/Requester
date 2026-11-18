/**
 * The two ARR integrations, as vocabulary both a server module and a client
 * component can hold.
 *
 * This lives in `lib` rather than next to the database code so the settings form
 * can name a type and print a label without pulling `getDb` into the browser
 * bundle. Before this file the same ternary was written out four times, and two
 * of those sites re-coerced a value TypeScript had already narrowed.
 */

export type IntegrationType = "radarr" | "sonarr";

export const INTEGRATION_TYPES: readonly IntegrationType[] = ["radarr", "sonarr"];

export function isIntegrationType(value: unknown): value is IntegrationType {
  return value === "radarr" || value === "sonarr";
}

/** The product's own spelling. Also the default row label. */
export function integrationLabel(type: IntegrationType): string {
  return type === "sonarr" ? "Sonarr" : "Radarr";
}