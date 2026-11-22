import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSessionUser } from "@/server/auth/session";
import { resolveUpdate } from "@/server/update";
import { checkUpdate } from "../src/app/(app)/settings/actions";

/**
 * "Check now" is a public endpoint. The page's admin guard does not cover it,
 * so the action has to refuse on its own — and a refusal must not leave a stamp
 * behind, because a stamped check is a claim that one ran.
 */

vi.mock("@/server/auth/session", () => ({ getSessionUser: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/update", () => ({ resolveUpdate: vi.fn() }));

const sessionMock = vi.mocked(getSessionUser);
const updateMock = vi.mocked(resolveUpdate);

beforeEach(() => {
  sessionMock.mockReset();
  updateMock.mockReset();
  updateMock.mockResolvedValue({
    state: "current",
    line: "Up to date · checked just now",
    canCheck: true,
    latest: "1.0.0",
  });
});

describe("only an admin can force a check", () => {
  it("refuses a signed-in non-admin and checks nothing", async () => {
    sessionMock.mockResolvedValue({ id: "u1", name: "Watcher", email: "w@test", role: "user" });

    await checkUpdate();

    expect(updateMock).not.toHaveBeenCalled();
  });

  it("refuses a signed-out caller", async () => {
    sessionMock.mockResolvedValue(null);

    await checkUpdate();

    expect(updateMock).not.toHaveBeenCalled();
  });

  it("forces the check for an admin", async () => {
    sessionMock.mockResolvedValue({ id: "a1", name: "Admin", email: "a@test", role: "admin" });

    await checkUpdate();

    expect(updateMock).toHaveBeenCalledTimes(1);
    const [firstCall] = updateMock.mock.calls;
    expect(firstCall?.[0]).toMatchObject({ force: true });
  });
});