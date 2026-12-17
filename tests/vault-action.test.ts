import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSessionUser } from "@/server/auth/session";
import { revalidatePath } from "next/cache";
import { listMediaServers, syncPlex } from "@/server/library";
import { syncSonarrLibrary } from "@/server/arr/library";
import { listIntegrations } from "@/server/settings";
import { refreshVault } from "../src/app/(app)/settings/vault/actions";

/**
 * The vault's Refresh is a public endpoint. The page's `requireAdmin()` does
 * not cover it, so the action has to refuse on its own — and a refusal must not
 * open a Plex or Sonarr socket.
 */

vi.mock("@/server/auth/session", () => ({ getSessionUser: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/library", () => ({ listMediaServers: vi.fn(), syncPlex: vi.fn() }));
vi.mock("@/server/arr/library", () => ({ syncSonarrLibrary: vi.fn() }));
vi.mock("@/server/settings", () => ({ listIntegrations: vi.fn() }));

const sessionMock = vi.mocked(getSessionUser);
const revalidateMock = vi.mocked(revalidatePath);
const serversMock = vi.mocked(listMediaServers);
const integrationsMock = vi.mocked(listIntegrations);
const plexMock = vi.mocked(syncPlex);
const sonarrMock = vi.mocked(syncSonarrLibrary);

beforeEach(() => {
  sessionMock.mockReset();
  revalidateMock.mockReset();
  serversMock.mockReset();
  integrationsMock.mockReset();
  plexMock.mockReset();
  sonarrMock.mockReset();

  serversMock.mockReturnValue([
    {
      id: "plex-1",
      kind: "plex",
      label: "Plex",
      baseUrl: "http://plex.test:32400",
      maskedSecret: "••••1234",
      readable: true,
      lastSyncedAt: null,
      lastSyncError: null,
      itemCount: 0,
      episodeCount: 0,
      historySyncedAt: null,
      historyError: null,
      playCount: 0,
      updatedAt: new Date(),
    },
  ]);
  integrationsMock.mockReturnValue([
    {
      id: "sonarr-1",
      type: "sonarr",
      label: "Sonarr",
      baseUrl: "http://sonarr.test:8989",
      maskedSecret: "••••abcd",
      readable: true,
      librarySyncedAt: null,
      libraryError: null,
      updatedAt: new Date(),
    },
  ]);
  plexMock.mockResolvedValue({
    ok: true,
    titles: 3,
    episodes: 3,
    plays: 9,
    history: { ok: true },
    seenAt: new Date(),
  });
  sonarrMock.mockResolvedValue({ ok: true, series: 1, episodes: 1, seenAt: new Date() });
});

describe("only an admin can refresh the vault", () => {
  it("refuses a signed-in non-admin and opens no socket", async () => {
    sessionMock.mockResolvedValue({ id: "u1", name: "Watcher", email: "w@test", role: "user" });

    const result = await refreshVault(null, new FormData());

    expect(result).toEqual({ ok: false, message: "Only an admin can refresh the vault." });
    expect(plexMock).not.toHaveBeenCalled();
    expect(sonarrMock).not.toHaveBeenCalled();
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("refuses a signed-out caller and opens no socket", async () => {
    sessionMock.mockResolvedValue(null);

    const result = await refreshVault(null, new FormData());

    expect(result?.ok).toBe(false);
    expect(plexMock).not.toHaveBeenCalled();
    expect(sonarrMock).not.toHaveBeenCalled();
  });

  it("refreshes both halves for an admin and revalidates the route", async () => {
    sessionMock.mockResolvedValue({ id: "a1", name: "Admin", email: "a@test", role: "admin" });

    const result = await refreshVault(null, new FormData());

    expect(result?.ok).toBe(true);
    expect(result?.message).toContain("Synced 3 titles");
    expect(result?.message).toContain("Sonarr reported 1 series");
    expect(revalidateMock).toHaveBeenCalledWith("/settings/vault");
    expect(revalidateMock).toHaveBeenCalledWith("/");
    expect(revalidateMock).toHaveBeenCalledWith("/browse", "layout");
    expect(revalidateMock).toHaveBeenCalledWith("/settings", "layout");
  });

  it("distinguishes Plex refused from unreachable", async () => {
    sessionMock.mockResolvedValue({ id: "a1", name: "Admin", email: "a@test", role: "admin" });
    integrationsMock.mockReturnValue([]);
    plexMock.mockResolvedValue({ ok: false, failure: "refused" });

    const result = await refreshVault(null, new FormData());

    expect(result?.ok).toBe(false);
    expect(result?.message).toContain("rejected the stored token");
  });

  it("says there is nothing to refresh when neither integration is configured", async () => {
    sessionMock.mockResolvedValue({ id: "a1", name: "Admin", email: "a@test", role: "admin" });
    serversMock.mockReturnValue([]);
    integrationsMock.mockReturnValue([]);

    const result = await refreshVault(null, new FormData());

    expect(result).toEqual({
      ok: false,
      message: "Configure Plex or Sonarr on Integrations first.",
    });
    expect(plexMock).not.toHaveBeenCalled();
    expect(sonarrMock).not.toHaveBeenCalled();
  });
});