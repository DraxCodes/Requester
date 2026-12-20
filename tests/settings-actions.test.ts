import { beforeEach, describe, expect, it, vi } from "vitest";

const sessionMock = vi.fn();
const headersMock = vi.fn();
const revalidateMock = vi.fn();

vi.mock("@/server/auth/session", () => ({
  getSessionUser: () => sessionMock(),
}));

vi.mock("next/headers", () => ({
  headers: () => headersMock(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidateMock(...args),
}));

const readNotifyTargetMock = vi.fn();
const clearNotifyTargetMock = vi.fn();
const saveNotifyTargetMock = vi.fn();
const notifyReadyMock = vi.fn();

vi.mock("@/server/notify", () => ({
  readNotifyTarget: () => readNotifyTargetMock(),
  clearNotifyTarget: () => clearNotifyTargetMock(),
  saveNotifyTarget: (raw: string) => saveNotifyTargetMock(raw),
  notifyReady: (...args: unknown[]) => notifyReadyMock(...args),
}));

const testPlexMock = vi.fn();
const syncPlexMock = vi.fn();
const writeMediaCheckMock = vi.fn();
const clearMediaCheckMock = vi.fn();
const listMediaServersMock = vi.fn();

vi.mock("@/server/library", () => ({
  clearMediaCheck: (...args: unknown[]) => clearMediaCheckMock(...args),
  listMediaServers: () => listMediaServersMock(),
  mediaTestMessage: (res: { ok: boolean }) => (res.ok ? "Plex ok" : "Plex failed"),
  normalizeMediaServerUrl: (raw: string) => ({ ok: true, value: raw.replace(/\/+$/, "") }),
  saveMediaServer: vi.fn(() => ({ ok: true })),
  syncPlex: () => syncPlexMock(),
  testPlex: (...args: unknown[]) => testPlexMock(...args),
  writeMediaCheck: (...args: unknown[]) => writeMediaCheckMock(...args),
}));

import {
  addAccount,
  changeAdminPassword,
  removeAccount,
  resetAccountPassword,
  revokeAccountSessions,
  saveApproval,
  saveArr,
  saveIntegrationDefaults,
  saveNotify,
  savePlex,
  saveStorageFloor,
  saveTmdb,
  setAccountBanned,
  updateRole,
} from "../src/app/(app)/settings/actions";
import { getDb } from "@/server/db";
import { appSetting, integration, mediaServer } from "@/server/db/schema";
import { saveIntegration } from "@/server/settings";
import { storedDefaults } from "@/server/arr";

function form(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  sessionMock.mockReset();
  sessionMock.mockResolvedValue({ id: "admin-1", name: "Admin", email: "a@test", role: "admin" });
  headersMock.mockReset();
  headersMock.mockResolvedValue(new Headers());
  revalidateMock.mockReset();
  readNotifyTargetMock.mockReset();
  clearNotifyTargetMock.mockReset();
  saveNotifyTargetMock.mockReset();
  notifyReadyMock.mockReset();
  testPlexMock.mockReset();
  syncPlexMock.mockReset();
  writeMediaCheckMock.mockReset();
  clearMediaCheckMock.mockReset();
  listMediaServersMock.mockReset();
  getDb().delete(appSetting).run();
  getDb().delete(integration).run();
  getDb().delete(mediaServer).run();
});

describe("saveApproval confirmation copy", () => {
  it("reflects autoMovie and autoTv accurately", async () => {
    const manualBoth = await saveApproval(
      null,
      form({ capGb: "20", percentOfFree: "10", tvCapGb: "20", tvPercentOfFree: "10" }),
    );
    expect(manualBoth?.message).toBe("Every film waits; every series waits.");

    const autoNoLimits = await saveApproval(
      null,
      form({
        capGb: "0",
        percentOfFree: "0",
        tvCapGb: "0",
        tvPercentOfFree: "0",
        autoMovie: "on",
        autoTv: "on",
      }),
    );
    expect(autoNoLimits?.message).toBe(
      "Every film goes straight to Radarr; every series goes straight to Sonarr.",
    );

    const autoWithLimits = await saveApproval(
      null,
      form({
        capGb: "30",
        percentOfFree: "0",
        tvCapGb: "0",
        tvPercentOfFree: "15",
        autoMovie: "on",
        autoTv: "on",
      }),
    );
    expect(autoWithLimits?.message).toBe(
      "Films wait over 30 GB; series wait over 15% of free space.",
    );
  });
});

describe("saveNotify env fallback copy", () => {
  it("does not claim alerts are off when NOTIFY_WEBHOOK_URL remains active", async () => {
    readNotifyTargetMock.mockReturnValue({ url: "https://ntfy.sh/topic", source: "env" });
    const withEnv = await saveNotify(null, form({ webhook: "" }));
    expect(withEnv?.ok).toBe(true);
    expect(withEnv?.message).toContain("NOTIFY_WEBHOOK_URL");
    expect(withEnv?.message).not.toBe("Alerts are off.");

    readNotifyTargetMock.mockReturnValue(null);
    const withoutEnv = await saveNotify(null, form({ webhook: "" }));
    expect(withoutEnv).toEqual({ kind: "save", ok: true, message: "Alerts are off." });
  });
});

describe("account action input validation", () => {
  it("rejects invalid role and ban intent instead of coercing", async () => {
    const badRole = await updateRole(null, form({ userId: "u1", role: "superuser" }));
    expect(badRole).toEqual({ kind: "role", ok: false, message: "Choose either admin or user." });

    const badBan = await setAccountBanned(null, form({ userId: "u1", intent: "archive" }));
    expect(badBan).toEqual({ kind: "ban", ok: false, message: "Unknown account action." });

    const shortPassword = await resetAccountPassword(null, form({ userId: "u1", password: "short" }));
    expect(shortPassword?.ok).toBe(false);
    expect(shortPassword?.kind).toBe("password");

    const badCreateRole = await addAccount(
      null,
      form({ name: "Test", email: "t@test", password: "valid password 123", role: "superuser" }),
    );
    expect(badCreateRole).toEqual({
      kind: "create",
      ok: false,
      message: "Choose either admin or user.",
    });

    const mismatchedOwn = await changeAdminPassword(
      null,
      form({
        currentPassword: "old password 123",
        newPassword: "new password 123",
        confirmPassword: "other password 123",
      }),
    );
    expect(mismatchedOwn).toEqual({
      kind: "own-password",
      ok: false,
      message: "The new passwords don’t match.",
    });

    sessionMock.mockResolvedValue({ id: "u1", name: "User", email: "u@test", role: "user" });
    const nonAdminRevoke = await revokeAccountSessions(null, form({ userId: "u2" }));
    expect(nonAdminRevoke?.ok).toBe(false);
    const nonAdminDelete = await removeAccount(null, form({ userId: "u2" }));
    expect(nonAdminDelete?.ok).toBe(false);
  });
});

describe("settings revalidation, Plex exfiltration guard, and TMDB test/remove", () => {
  it("revalidates /settings layout when a stored Radarr check stamp is written", async () => {
    saveIntegration({
      type: "radarr",
      label: "Radarr",
      baseUrl: "http://radarr:7878",
      secret: "radarr-key-123456",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ version: "5.2.6" }), { status: 200 })),
    );
    try {
      const res = await saveArr(
        null,
        form({ type: "radarr", intent: "test", baseUrl: "http://radarr:7878", secret: "" }),
      );
      expect(res?.ok).toBe(true);
      expect(revalidateMock).toHaveBeenCalledWith("/settings", "layout");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("blocks Plex cross-origin stored-token test, revalidates on stamped test, and distinguishes refused sync", async () => {
    listMediaServersMock.mockReturnValue([
      {
        id: "plex-1",
        kind: "plex",
        label: "Plex",
        baseUrl: "http://plex:32400",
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

    const crossUrl = await savePlex(
      null,
      form({ intent: "test", baseUrl: "http://evil:32400", secret: "" }),
    );
    expect(crossUrl?.ok).toBe(false);
    expect(crossUrl?.message).toContain("new address");
    expect(testPlexMock).not.toHaveBeenCalled();

    testPlexMock.mockResolvedValue({ ok: true, sections: 2, attempted: true });
    const sameUrl = await savePlex(
      null,
      form({ intent: "test", baseUrl: "http://plex:32400", secret: "" }),
    );
    expect(sameUrl?.ok).toBe(true);
    expect(writeMediaCheckMock).toHaveBeenCalledWith("plex", true);
    expect(revalidateMock).toHaveBeenCalledWith("/settings", "layout");

    syncPlexMock.mockResolvedValue({ ok: false, failure: "refused" });
    const refusedSync = await savePlex(null, form({ intent: "sync" }));
    expect(refusedSync?.ok).toBe(false);
    expect(refusedSync?.message).toContain("rejected that token");
  });

  it("revalidates /browse layout on saveStorageFloor and supports TMDB test/remove", async () => {
    const floor = await saveStorageFloor(null, form({ floorGb: "25" }));
    expect(floor?.ok).toBe(true);
    expect(revalidateMock).toHaveBeenCalledWith("/browse", "layout");

    const saved = await saveTmdb(
      null,
      form({ intent: "save", secret: "0123456789abcdef0123456789abcdef" }),
    );
    expect(saved?.ok).toBe(true);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 200 })));
    try {
      const tested = await saveTmdb(null, form({ intent: "test", secret: "" }));
      expect(tested).toEqual({ kind: "test", ok: true, message: "TMDB answered. The key works." });
    } finally {
      vi.unstubAllGlobals();
    }

    const removed = await saveTmdb(null, form({ intent: "remove" }));
    expect(removed).toEqual({ kind: "remove", ok: true, message: "TMDB key removed." });
  });

  it("removes the stored Plex row and clears its check stamp", async () => {
    listMediaServersMock.mockReturnValue([]);
    const now = new Date();
    getDb()
      .insert(mediaServer)
      .values({
        id: "plex-row",
        kind: "plex",
        label: "Plex",
        baseUrl: "http://plex:32400",
        secretEnc: "enc",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const removed = await savePlex(null, form({ intent: "remove" }));
    expect(removed).toEqual({ kind: "remove", ok: true, message: "Plex removed." });
    expect(getDb().select().from(mediaServer).all()).toHaveLength(0);
    expect(clearMediaCheckMock).toHaveBeenCalledWith("plex");
    expect(revalidateMock).toHaveBeenCalledWith("/settings", "layout");
    expect(revalidateMock).toHaveBeenCalledWith("/");
    expect(revalidateMock).toHaveBeenCalledWith("/browse", "layout");
  });

  it("validates and saves integration request defaults", async () => {
    const missing = await saveIntegrationDefaults(
      null,
      form({ type: "radarr", qualityProfileId: "1", rootFolder: "/movies" }),
    );
    expect(missing?.ok).toBe(false);

    saveIntegration({
      type: "radarr",
      label: "Radarr",
      baseUrl: "http://radarr:7878",
      secret: "radarr-key-123456",
    });

    const badProfile = await saveIntegrationDefaults(
      null,
      form({ type: "radarr", qualityProfileId: "0", rootFolder: "/movies" }),
    );
    expect(badProfile?.ok).toBe(false);

    const saved = await saveIntegrationDefaults(
      null,
      form({ type: "radarr", qualityProfileId: "4", rootFolder: "/movies" }),
    );
    expect(saved).toEqual({ kind: "save", ok: true, message: "Radarr defaults saved." });
    expect(storedDefaults("radarr")).toEqual({ qualityProfileId: 4, rootFolder: "/movies" });
    expect(revalidateMock).toHaveBeenCalledWith("/settings/integrations");
    expect(revalidateMock).toHaveBeenCalledWith("/requests");
  });
});
