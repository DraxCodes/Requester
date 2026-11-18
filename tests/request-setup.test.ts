import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/server/db";
import { integration } from "@/server/db/schema";
import { getSessionUser } from "@/server/auth/session";
import { saveIntegration } from "@/server/settings";
import { storedDefaults } from "@/server/arr";
import { saveRequestDefaults } from "../src/app/(app)/requests/actions";

/**
 * The setup step's guard.
 *
 * A server action is a public endpoint: the page that renders the form is
 * admin-gated, but nothing stops a signed-in member from posting to the action
 * directly. The refusal has to live here, and the write has to keep the app's
 * one-request-shape promise — a profile id and a folder, nothing more.
 */

vi.mock("@/server/auth/session", () => ({ getSessionUser: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const sessionMock = vi.mocked(getSessionUser);

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const GOOD = { type: "radarr", qualityProfileId: "7", rootFolder: "/storage/Movies" };

beforeEach(() => {
  getDb().delete(integration).run();
  sessionMock.mockReset();
  saveIntegration({ type: "radarr", label: "Radarr", baseUrl: "http://radarr.test:7878", secret: "abcdef1234567890" });
});

describe("only an admin", () => {
  it("refuses a signed-in non-admin and writes nothing", async () => {
    sessionMock.mockResolvedValue({ id: "u1", name: "Watcher", email: "w@test", role: "user" });

    const state = await saveRequestDefaults(null, form(GOOD));

    expect(state).toMatchObject({ ok: false });
    expect(storedDefaults("radarr")).toBeNull();
  });

  it("refuses a signed-out caller", async () => {
    sessionMock.mockResolvedValue(null);

    expect(await saveRequestDefaults(null, form(GOOD))).toMatchObject({ ok: false });
    expect(storedDefaults("radarr")).toBeNull();
  });
});

describe("an admin", () => {
  beforeEach(() => {
    sessionMock.mockResolvedValue({ id: "a1", name: "Admin", email: "a@test", role: "admin" });
  });

  it("stores the pair on the integration row", async () => {
    const state = await saveRequestDefaults(null, form(GOOD));

    expect(state).toMatchObject({ ok: true });
    expect(storedDefaults("radarr")).toEqual({ qualityProfileId: 7, rootFolder: "/storage/Movies" });
  });

  it("refuses an integration that was never configured", async () => {
    const state = await saveRequestDefaults(null, form({ ...GOOD, type: "sonarr" }));

    expect(state).toMatchObject({ ok: false });
    expect(storedDefaults("sonarr")).toBeNull();
  });

  it("refuses a profile or a folder that is not there", async () => {
    for (const values of [
      { ...GOOD, qualityProfileId: "" },
      { ...GOOD, qualityProfileId: "0" },
      { ...GOOD, qualityProfileId: "1.5" },
      { ...GOOD, rootFolder: "   " },
    ]) {
      expect(await saveRequestDefaults(null, form(values)), JSON.stringify(values)).toMatchObject({ ok: false });
    }
    expect(storedDefaults("radarr")).toBeNull();
  });

  it("refuses a type it does not know", async () => {
    expect(await saveRequestDefaults(null, form({ ...GOOD, type: "lidarr" }))).toMatchObject({ ok: false });
    expect(storedDefaults("radarr")).toBeNull();
  });
});