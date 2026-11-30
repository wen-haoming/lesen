import { hasChromeRuntime, storageGet, storageSet } from "./chrome-api";
import { PRODUCT_VERSION } from "./product-version";

export const EXTENSION_UPDATE_STATE_KEY = "owlivo_extension_update_state_v1";

export type JustUpdatedNotice = {
  version: string;
  previousVersion: string | null;
  updatedAt: number;
};

export type ExtensionUpdateState = {
  /** A newer Chrome Web Store version downloaded and waiting for reload. */
  pendingVersion: string | null;
  /** Recorded on chrome.runtime.onInstalled(reason="update") until acknowledged. */
  justUpdated: JustUpdatedNotice | null;
};

export type UpdateCheckResult =
  | { status: "update_available"; version: string }
  | { status: "no_update" }
  | { status: "throttled" }
  | { status: "unsupported" };

export const EMPTY_UPDATE_STATE: ExtensionUpdateState = {
  pendingVersion: null,
  justUpdated: null,
};

/**
 * Returns the actual running extension version from manifest.json when inside
 * Chrome extension runtime, falling back to build-time PRODUCT_VERSION in
 * preview or test environments.
 */
export function getRuntimeVersion(): string {
  try {
    if (typeof chrome !== "undefined" && typeof chrome.runtime?.getManifest === "function") {
      const manifestVersion = String(chrome.runtime.getManifest()?.version || "").trim();
      if (manifestVersion) return manifestVersion;
    }
  } catch {
    // Ignore errors in non-extension environments and fall back to build-time version.
  }
  return PRODUCT_VERSION;
}

export function normalizeUpdateState(raw: unknown, currentVersion: string): ExtensionUpdateState {
  if (!raw || typeof raw !== "object") return { ...EMPTY_UPDATE_STATE };
  const record = raw as Record<string, unknown>;
  const rawPending = typeof record.pendingVersion === "string" ? record.pendingVersion.trim() : "";
  const pendingVersion = rawPending && rawPending !== currentVersion ? rawPending : null;

  let justUpdated: JustUpdatedNotice | null = null;
  if (record.justUpdated && typeof record.justUpdated === "object") {
    const notice = record.justUpdated as Record<string, unknown>;
    const version = typeof notice.version === "string" ? notice.version.trim() : "";
    const previousRaw =
      typeof notice.previousVersion === "string" ? notice.previousVersion.trim() : "";
    const updatedAt = typeof notice.updatedAt === "number" && Number.isFinite(notice.updatedAt)
      ? notice.updatedAt
      : 0;
    if (version && version === currentVersion && previousRaw !== currentVersion) {
      justUpdated = {
        version,
        previousVersion: previousRaw || null,
        updatedAt,
      };
    }
  }

  return { pendingVersion, justUpdated };
}

export function nextStateOnInstalled(
  prev: ExtensionUpdateState,
  details: { reason?: string; previousVersion?: string },
  currentVersion: string,
  now = Date.now(),
): ExtensionUpdateState {
  const normalized = normalizeUpdateState(prev, currentVersion);
  if (details.reason === "install") {
    return { ...EMPTY_UPDATE_STATE };
  }
  if (details.reason === "update") {
    const previousVersion = String(details.previousVersion || "").trim() || null;
    if (!previousVersion || previousVersion === currentVersion) {
      return { pendingVersion: null, justUpdated: normalized.justUpdated };
    }
    return {
      pendingVersion: null,
      justUpdated: {
        version: currentVersion,
        previousVersion,
        updatedAt: now,
      },
    };
  }
  return normalized;
}

export function nextStateOnUpdateAvailable(
  prev: ExtensionUpdateState,
  nextVersion: string | undefined,
  currentVersion: string,
): ExtensionUpdateState {
  const normalized = normalizeUpdateState(prev, currentVersion);
  const candidate = String(nextVersion || "").trim();
  if (!candidate || candidate === currentVersion) {
    return normalized;
  }
  return {
    ...normalized,
    pendingVersion: candidate,
  };
}

export function hasUnreadUpdateNotice(state: ExtensionUpdateState): boolean {
  return Boolean(state.pendingVersion || state.justUpdated);
}

export async function readExtensionUpdateState(
  currentVersion = getRuntimeVersion(),
): Promise<ExtensionUpdateState> {
  const data = await storageGet([EXTENSION_UPDATE_STATE_KEY]);
  if (!data) return { ...EMPTY_UPDATE_STATE };
  return normalizeUpdateState(data[EXTENSION_UPDATE_STATE_KEY], currentVersion);
}

export async function writeExtensionUpdateState(state: ExtensionUpdateState): Promise<void> {
  await storageSet({ [EXTENSION_UPDATE_STATE_KEY]: state });
}

export async function clearJustUpdatedNotice(
  currentVersion = getRuntimeVersion(),
): Promise<ExtensionUpdateState> {
  const prev = await readExtensionUpdateState(currentVersion);
  if (!prev.justUpdated) return prev;
  const next: ExtensionUpdateState = {
    pendingVersion: prev.pendingVersion,
    justUpdated: null,
  };
  await writeExtensionUpdateState(next);
  return next;
}

export async function requestExtensionUpdateCheck(
  currentVersion = getRuntimeVersion(),
): Promise<UpdateCheckResult> {
  if (!hasChromeRuntime() || typeof chrome.runtime?.requestUpdateCheck !== "function") {
    return { status: "unsupported" };
  }
  return new Promise((resolve) => {
    try {
      chrome.runtime.requestUpdateCheck((status, details) => {
        if (chrome.runtime.lastError) {
          resolve({ status: "unsupported" });
          return;
        }
        if (status === "update_available") {
          const nextVersion = String(details?.version || "").trim();
          if (nextVersion && nextVersion !== currentVersion) {
            void readExtensionUpdateState(currentVersion)
              .then((prev) =>
                writeExtensionUpdateState(
                  nextStateOnUpdateAvailable(prev, nextVersion, currentVersion),
                ),
              )
              .catch(() => {});
            resolve({ status: "update_available", version: nextVersion });
            return;
          }
          resolve({ status: "no_update" });
          return;
        }
        if (status === "throttled") {
          resolve({ status: "throttled" });
          return;
        }
        resolve({ status: "no_update" });
      });
    } catch {
      resolve({ status: "unsupported" });
    }
  });
}

export function reloadExtension(): boolean {
  if (!hasChromeRuntime() || typeof chrome.runtime?.reload !== "function") {
    return false;
  }
  try {
    chrome.runtime.reload();
    return true;
  } catch {
    return false;
  }
}
