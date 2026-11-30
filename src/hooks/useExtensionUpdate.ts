import { useCallback, useEffect, useState } from "react";
import {
  EMPTY_UPDATE_STATE,
  EXTENSION_UPDATE_STATE_KEY,
  clearJustUpdatedNotice,
  getRuntimeVersion,
  hasUnreadUpdateNotice,
  normalizeUpdateState,
  readExtensionUpdateState,
  reloadExtension,
  requestExtensionUpdateCheck,
  type ExtensionUpdateState,
  type UpdateCheckResult,
} from "@/lib/extension-update";

export type UpdateCheckFeedback = {
  kind: "idle" | "latest" | "available" | "throttled" | "unsupported";
  message: string;
};

const IDLE_FEEDBACK: UpdateCheckFeedback = { kind: "idle", message: "" };

export function useExtensionUpdate(enabled = true) {
  const version = getRuntimeVersion();
  const [state, setState] = useState<ExtensionUpdateState>(EMPTY_UPDATE_STATE);
  const [checking, setChecking] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<UpdateCheckFeedback>(IDLE_FEEDBACK);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void readExtensionUpdateState(version).then((loaded) => {
      if (active) setState(loaded);
    });

    if (typeof chrome === "undefined" || !chrome.storage?.onChanged) {
      return () => {
        active = false;
      };
    }

    const onChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName !== "local" || !(EXTENSION_UPDATE_STATE_KEY in changes)) return;
      const next = normalizeUpdateState(changes[EXTENSION_UPDATE_STATE_KEY]?.newValue, version);
      setState(next);
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      active = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, [enabled, version]);

  const checkForUpdate = useCallback(async (): Promise<UpdateCheckResult> => {
    setChecking(true);
    setCheckFeedback(IDLE_FEEDBACK);
    try {
      const result = await requestExtensionUpdateCheck(version);
      if (result.status === "update_available") {
        setState((prev) => ({ ...prev, pendingVersion: result.version }));
        setCheckFeedback({
          kind: "available",
          message: `发现新版本 v${result.version}，重启扩展即可生效`,
        });
      } else if (result.status === "no_update") {
        setCheckFeedback({ kind: "latest", message: "当前已是最新版本" });
      } else if (result.status === "throttled") {
        setCheckFeedback({ kind: "throttled", message: "商店检查过于频繁，请稍后再试" });
      } else {
        setCheckFeedback({
          kind: "unsupported",
          message: "当前环境不支持商店检查更新",
        });
      }
      return result;
    } finally {
      setChecking(false);
    }
  }, [version]);

  const applyUpdate = useCallback(() => {
    reloadExtension();
  }, []);

  const acknowledgeUpdated = useCallback(async () => {
    const next = await clearJustUpdatedNotice(version);
    setState(next);
  }, [version]);

  return {
    version,
    pendingVersion: state.pendingVersion,
    justUpdated: state.justUpdated,
    hasUpdateNotice: hasUnreadUpdateNotice(state),
    checking,
    checkFeedback,
    checkForUpdate,
    applyUpdate,
    acknowledgeUpdated,
  };
}
