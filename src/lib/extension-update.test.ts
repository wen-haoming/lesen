import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_UPDATE_STATE,
  EXTENSION_UPDATE_STATE_KEY,
  getRuntimeVersion,
  hasUnreadUpdateNotice,
  nextStateOnInstalled,
  nextStateOnUpdateAvailable,
  normalizeUpdateState,
  requestExtensionUpdateCheck,
} from "./extension-update";
import { PRODUCT_VERSION } from "./product-version";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("extension update state", () => {
  it("reads manifest version when chrome.runtime.getManifest is available and falls back to PRODUCT_VERSION", () => {
    expect(getRuntimeVersion()).toBe(PRODUCT_VERSION);
    vi.stubGlobal("chrome", {
      runtime: {
        getManifest: () => ({ version: "1.9.0" }),
      },
    });
    expect(getRuntimeVersion()).toBe("1.9.0");
  });

  it("clears stale pendingVersion and mismatched justUpdated during normalization", () => {
    expect(
      normalizeUpdateState(
        {
          pendingVersion: "1.8.11",
          justUpdated: { version: "1.8.10", previousVersion: "1.8.9", updatedAt: 100 },
        },
        "1.8.11",
      ),
    ).toEqual(EMPTY_UPDATE_STATE);

    expect(
      normalizeUpdateState(
        {
          pendingVersion: "1.8.12",
          justUpdated: { version: "1.8.11", previousVersion: "1.8.10", updatedAt: 123 },
        },
        "1.8.11",
      ),
    ).toEqual({
      pendingVersion: "1.8.12",
      justUpdated: { version: "1.8.11", previousVersion: "1.8.10", updatedAt: 123 },
    });
  });

  it("records justUpdated and clears pendingVersion on version upgrade, but ignores same-version reload", () => {
    const upgraded = nextStateOnInstalled(
      { pendingVersion: "1.8.11", justUpdated: null },
      { reason: "update", previousVersion: "1.8.10" },
      "1.8.11",
      1000,
    );
    expect(upgraded).toEqual({
      pendingVersion: null,
      justUpdated: { version: "1.8.11", previousVersion: "1.8.10", updatedAt: 1000 },
    });
    expect(hasUnreadUpdateNotice(upgraded)).toBe(true);

    const sameVersionReload = nextStateOnInstalled(
      EMPTY_UPDATE_STATE,
      { reason: "update", previousVersion: "1.8.11" },
      "1.8.11",
      2000,
    );
    expect(sameVersionReload).toEqual(EMPTY_UPDATE_STATE);
    expect(hasUnreadUpdateNotice(sameVersionReload)).toBe(false);
  });

  it("records pendingVersion on onUpdateAvailable only when newer than current", () => {
    const pending = nextStateOnUpdateAvailable(EMPTY_UPDATE_STATE, "1.8.12", "1.8.11");
    expect(pending.pendingVersion).toBe("1.8.12");
    expect(hasUnreadUpdateNotice(pending)).toBe(true);

    const same = nextStateOnUpdateAvailable(EMPTY_UPDATE_STATE, "1.8.11", "1.8.11");
    expect(same.pendingVersion).toBeNull();
  });

  it("handles chrome.runtime.requestUpdateCheck statuses and persists pendingVersion", async () => {
    expect(await requestExtensionUpdateCheck("1.8.11")).toEqual({ status: "unsupported" });

    const stored: Record<string, unknown> = {};
    vi.stubGlobal("chrome", {
      runtime: {
        id: "ext-id",
        requestUpdateCheck: (cb: (status: string, details?: { version?: string }) => void) => {
          cb("update_available", { version: "1.8.12" });
        },
      },
      storage: {
        local: {
          get: (_keys: unknown, cb: (data: Record<string, unknown>) => void) => cb(stored),
          set: (obj: Record<string, unknown>, cb: () => void) => {
            Object.assign(stored, obj);
            cb();
          },
        },
      },
    });

    const result = await requestExtensionUpdateCheck("1.8.11");
    expect(result).toEqual({ status: "update_available", version: "1.8.12" });
    await Promise.resolve();
    await Promise.resolve();
    expect(stored[EXTENSION_UPDATE_STATE_KEY]).toEqual({
      pendingVersion: "1.8.12",
      justUpdated: null,
    });
  });
});
