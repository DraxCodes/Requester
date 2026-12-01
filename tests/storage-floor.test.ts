import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { appSetting } from "@/server/db/schema";
import {
  DEFAULT_STORAGE_FLOOR_GB,
  readStorageFloorBytes,
  readStorageFloorGb,
  saveStorageFloorGb,
} from "@/server/capacity/floor";
import { planAsk } from "@/server/capacity/plan";
import { writeSetting } from "@/server/settings/store";

/**
 * The storage floor, on its own.
 *
 * Two halves that are worth testing apart from everything that reads arr: the
 * subtraction that decides whether the ask stops, and the one setting that can
 * switch the whole lane off. Neither needs a socket, a request row or a browser.
 */

const GB = 1024 ** 3;

beforeEach(() => {
  getDb().delete(appSetting).run();
});

describe("planAsk", () => {
  it("blocks when the download would leave less than the floor", () => {
    expect(planAsk({ freeBytes: 30 * GB, estimateBytes: 12 * GB, floorBytes: 20 * GB })).toEqual({
      freeAfterBytes: 18 * GB,
      blocks: true,
    });
  });

  it("lets the ask through when it lands exactly on the floor", () => {
    // "Under" is strictly under: leaving exactly 20 GB is the policy being met,
    // not narrowly missed.
    expect(planAsk({ freeBytes: 32 * GB, estimateBytes: 12 * GB, floorBytes: 20 * GB })).toEqual({
      freeAfterBytes: 20 * GB,
      blocks: false,
    });
  });

  it("has no opinion when the floor is off", () => {
    expect(planAsk({ freeBytes: 1 * GB, estimateBytes: 12 * GB, floorBytes: 0 })).toBeNull();
    expect(planAsk({ freeBytes: 1 * GB, estimateBytes: 12 * GB, floorBytes: null })).toBeNull();
  });

  it("has no opinion when a number is missing", () => {
    expect(planAsk({ freeBytes: null, estimateBytes: 12 * GB, floorBytes: 20 * GB })).toBeNull();
    expect(planAsk({ freeBytes: 30 * GB, estimateBytes: null, floorBytes: 20 * GB })).toBeNull();
    expect(planAsk({ freeBytes: 30 * GB, estimateBytes: 0, floorBytes: 20 * GB })).toBeNull();
  });
});

describe("the floor setting", () => {
  it("is 20 GB before anybody sets it", () => {
    expect(readStorageFloorGb()).toBe(DEFAULT_STORAGE_FLOOR_GB);
    expect(readStorageFloorBytes()).toBe(20 * GB);
  });

  it("rounds to whole gigabytes and reads back", () => {
    saveStorageFloorGb(35.6);
    expect(readStorageFloorGb()).toBe(36);
    expect(readStorageFloorBytes()).toBe(36 * GB);
  });

  it("treats zero as off, in bytes as well as in gigabytes", () => {
    saveStorageFloorGb(0);
    expect(readStorageFloorGb()).toBe(0);
    expect(readStorageFloorBytes()).toBeNull();
  });

  it("falls back to the default when the stored value is not a number", () => {
    writeSetting("storage.floorGb", "plenty");
    expect(readStorageFloorGb()).toBe(DEFAULT_STORAGE_FLOOR_GB);
  });

  it("clamps a value nobody meant", () => {
    saveStorageFloorGb(5_000_000);
    expect(readStorageFloorGb()).toBe(1_000_000);
  });
});