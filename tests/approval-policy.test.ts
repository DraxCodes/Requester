import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { appSetting } from "@/server/db/schema";
import {
  DEFAULT_APPROVAL_CAP_GB,
  DEFAULT_APPROVAL_PERCENT,
  decideAsk,
  readApprovalPolicy,
  readApprovalSettings,
  saveApprovalSettings,
  type ApprovalPolicy,
} from "@/server/capacity/approval";
import { writeSetting } from "@/server/settings/store";

/**
 * The gate's policy, on its own.
 *
 * Two halves worth testing apart from arr and the route: the decision, which is
 * arithmetic and a switch, and the four settings that carry it. No socket, no
 * request row, no browser.
 */

const GB = 1024 ** 3;

const POLICY: ApprovalPolicy = {
  capBytes: 20 * GB,
  percentOfFree: 10,
  tvCapBytes: 20 * GB,
  tvPercentOfFree: 10,
  autoMovie: true,
  autoTv: false,
};

beforeEach(() => {
  getDb().delete(appSetting).run();
});

describe("decideAsk, films", () => {
  it("waits when the ask is over the absolute cap", () => {
    expect(decideAsk({ mediaType: "movie", estimateBytes: 21 * GB, freeBytes: 500 * GB, policy: POLICY })).toEqual({
      pending: true,
      reason: "cap",
    });
  });

  it("lets an ask exactly on the cap through: over is strictly over", () => {
    expect(decideAsk({ mediaType: "movie", estimateBytes: 20 * GB, freeBytes: 500 * GB, policy: POLICY })).toEqual({
      pending: false,
      reason: null,
    });
  });

  it("waits when the ask is a big enough share of what is left", () => {
    // 12 GB of 100 GB free is over a tenth, and under the 20 GB cap.
    expect(decideAsk({ mediaType: "movie", estimateBytes: 12 * GB, freeBytes: 100 * GB, policy: POLICY })).toEqual({
      pending: true,
      reason: "share",
    });
  });

  it("waits when the disk is 100% full (0 B free)", () => {
    expect(decideAsk({ mediaType: "movie", estimateBytes: 1 * GB, freeBytes: 0, policy: POLICY })).toEqual({
      pending: true,
      reason: "share",
    });
  });

  it("does not wait when the share trigger is switched off", () => {
    expect(
      decideAsk({
        mediaType: "movie",
        estimateBytes: 12 * GB,
        freeBytes: 100 * GB,
        policy: { ...POLICY, percentOfFree: 0 },
      }),
    ).toEqual({ pending: false, reason: null });
  });

  it("does not wait when the cap is switched off", () => {
    expect(
      decideAsk({
        mediaType: "movie",
        estimateBytes: 40 * GB,
        freeBytes: 1_000 * GB,
        policy: { ...POLICY, capBytes: null },
      }),
    ).toEqual({ pending: false, reason: null });
  });

  it("waits on every film when auto-approve is off, even a small one", () => {
    expect(
      decideAsk({ mediaType: "movie", estimateBytes: 1 * GB, freeBytes: 500 * GB, policy: { ...POLICY, autoMovie: false } }),
    ).toEqual({ pending: true, reason: "manual" });
  });

  it("never invents a decision from a missing number", () => {
    // No estimate and nothing to compare: the switch decides, exactly as it
    // would have before the gate existed.
    expect(decideAsk({ mediaType: "movie", estimateBytes: null, freeBytes: null, policy: POLICY })).toEqual({
      pending: false,
      reason: null,
    });
    expect(decideAsk({ mediaType: "movie", estimateBytes: 12 * GB, freeBytes: null, policy: POLICY })).toEqual({
      pending: false,
      reason: null,
    });
  });
});

describe("decideAsk, series", () => {
  it("waits because nothing can size it yet and the switch is off", () => {
    expect(decideAsk({ mediaType: "tv", estimateBytes: null, freeBytes: 500 * GB, policy: POLICY })).toEqual({
      pending: true,
      reason: "manual",
    });
  });

  it("goes straight through when the admin has turned the switch on", () => {
    expect(
      decideAsk({ mediaType: "tv", estimateBytes: null, freeBytes: 500 * GB, policy: { ...POLICY, autoTv: true } }),
    ).toEqual({ pending: false, reason: null });
  });
});

describe("the approval settings", () => {
  it("are the roadmap's defaults before anybody sets them", () => {
    const settings = readApprovalSettings();
    expect(settings).toEqual({
      capGb: DEFAULT_APPROVAL_CAP_GB,
      percentOfFree: DEFAULT_APPROVAL_PERCENT,
      tvCapGb: DEFAULT_APPROVAL_CAP_GB,
      tvPercentOfFree: DEFAULT_APPROVAL_PERCENT,
      autoMovie: true,
      autoTv: false,
    });
    expect(readApprovalPolicy().capBytes).toBe(DEFAULT_APPROVAL_CAP_GB * GB);
  });

  it("round-trip, including off", () => {
    saveApprovalSettings({ capGb: 0, percentOfFree: 0, autoMovie: false, autoTv: true });
    const settings = readApprovalSettings();
    expect(settings).toEqual({
      capGb: 0,
      percentOfFree: 0,
      tvCapGb: 0,
      tvPercentOfFree: 0,
      autoMovie: false,
      autoTv: true,
    });
    expect(readApprovalPolicy().capBytes).toBeNull();
    expect(readApprovalPolicy().tvCapBytes).toBeNull();
  });

  it("fall back to the default when somebody wrote nonsense", () => {
    writeSetting("approval.capGb", "lots");
    writeSetting("approval.percentOfFree", "-4");
    writeSetting("approval.autoMovie", "maybe");
    expect(readApprovalSettings()).toEqual({
      capGb: DEFAULT_APPROVAL_CAP_GB,
      percentOfFree: DEFAULT_APPROVAL_PERCENT,
      tvCapGb: DEFAULT_APPROVAL_CAP_GB,
      tvPercentOfFree: DEFAULT_APPROVAL_PERCENT,
      autoMovie: true,
      autoTv: false,
    });
  });

  it("clamp a number nobody meant", () => {
    saveApprovalSettings({ capGb: 9_000_000, percentOfFree: 400, autoMovie: true, autoTv: false });
    expect(readApprovalSettings().capGb).toBe(1_000_000);
    expect(readApprovalSettings().percentOfFree).toBe(100);
  });
});

describe("the two pairs are independent", () => {
  it("lets series keep the old policy when only films were configured", () => {
    saveApprovalSettings({ capGb: 40, percentOfFree: 5, autoMovie: true, autoTv: false });
    // Omitted series values inherit the film pair, so a pre-split database keeps
    // the policy it actually had.
    expect(readApprovalSettings()).toMatchObject({ tvCapGb: 40, tvPercentOfFree: 5 });
  });

  it("keeps a series pair that was written", () => {
    saveApprovalSettings({
      capGb: 20,
      percentOfFree: 10,
      tvCapGb: 100,
      tvPercentOfFree: 25,
      autoMovie: true,
      autoTv: true,
    });

    expect(readApprovalSettings()).toMatchObject({
      capGb: 20,
      percentOfFree: 10,
      tvCapGb: 100,
      tvPercentOfFree: 25,
    });
    expect(readApprovalPolicy().tvCapBytes).toBe(100 * GB);
  });

  it("judges each media type against its own ceiling", () => {
    const policy: ApprovalPolicy = {
      capBytes: 20 * GB,
      percentOfFree: 10,
      tvCapBytes: 100 * GB,
      tvPercentOfFree: 10,
      autoMovie: true,
      autoTv: true,
    };

    // 50 GB is over the film ceiling and under the series one.
    expect(decideAsk({ mediaType: "movie", estimateBytes: 50 * GB, freeBytes: 900 * GB, policy })).toEqual({
      pending: true,
      reason: "cap",
    });
    expect(decideAsk({ mediaType: "tv", estimateBytes: 50 * GB, freeBytes: 900 * GB, policy })).toEqual({
      pending: false,
      reason: null,
    });
  });
});
