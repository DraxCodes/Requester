import type { MediaType } from "@/server/metadata";
import { integrationFor } from "@/lib/request-copy";
import { locate } from "./client";
import { storedDefaults } from "./defaults";

/**
 * Can this app honour a request right now?
 *
 * Two different blockers, and the person reading the screen needs to know which:
 * no integration row at all ("add Radarr in Settings"), or a row with no quality
 * profile and folder chosen yet ("finish request setup"). Both are read from
 * SQLite; this function opens no socket, so a title page can ask it while it
 * renders.
 */
export function setupBlock(mediaType: MediaType): "unconfigured" | "unset" | null {
  const type = integrationFor(mediaType);
  if (!locate(type)) return "unconfigured";
  if (!storedDefaults(type)) return "unset";
  return null;
}