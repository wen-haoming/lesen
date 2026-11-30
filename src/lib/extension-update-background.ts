import {
  getRuntimeVersion,
  nextStateOnInstalled,
  nextStateOnUpdateAvailable,
  readExtensionUpdateState,
  writeExtensionUpdateState,
} from "./extension-update";

let updateHooksInstalled = false;

/**
 * Registers Chrome extension lifecycle listeners for store updates.
 * Must be invoked synchronously on Service Worker startup.
 */
export function installExtensionUpdateHooks(): void {
  if (updateHooksInstalled) return;
  updateHooksInstalled = true;

  if (typeof chrome === "undefined" || !chrome.runtime) return;

  chrome.runtime.onInstalled?.addListener((details) => {
    void (async () => {
      const currentVersion = getRuntimeVersion();
      const prev = await readExtensionUpdateState(currentVersion);
      const next = nextStateOnInstalled(prev, details || {}, currentVersion);
      await writeExtensionUpdateState(next);
    })();
  });

  chrome.runtime.onUpdateAvailable?.addListener((details) => {
    void (async () => {
      const currentVersion = getRuntimeVersion();
      const prev = await readExtensionUpdateState(currentVersion);
      const next = nextStateOnUpdateAvailable(prev, details?.version, currentVersion);
      await writeExtensionUpdateState(next);
    })();
  });
}
