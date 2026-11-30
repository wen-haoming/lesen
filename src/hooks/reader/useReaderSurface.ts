import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { hasChromeRuntime, sendRuntime, storageSet } from "@/lib/chrome-api";
import { detectShellMode } from "@/lib/shell-mode";
import type { ReaderState, Settings } from "./reader-types";

/**
 * 扩展窗口形态（popup / sidebar / window / home）切换与一致性守卫。
 */
export function useReaderSurface({
  settings,
  shellReady,
  previewModeRef,
  setState,
  setNotice,
  showToast,
}: {
  settings: Settings;
  shellReady: boolean;
  previewModeRef: MutableRefObject<boolean>;
  setState: Dispatch<SetStateAction<ReaderState>>;
  setNotice: (text: string, autoHide?: boolean) => void;
  showToast: (text: string) => void;
}) {
  const browserWindowIdRef = useRef(0);

  useEffect(() => {
    if (!hasChromeRuntime() || !chrome.tabs?.query) return;
    // 弹窗里 getCurrent 拿到的是弹窗窗口，侧栏挂不上去。这里记所属浏览器窗口。
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      void chrome.runtime.lastError;
      const windowId = tabs?.[0]?.windowId;
      if (windowId) browserWindowIdRef.current = windowId;
    });
  }, []);

  const requestSidebar = useCallback(() => {
    const windowId = browserWindowIdRef.current;
    return sendRuntime({
      type: "POPUP_OPEN_SIDEBAR",
      ...(windowId ? { windowId } : {}),
    });
  }, []);

  const openWindow = useCallback(async () => {
    if (previewModeRef.current) {
      showToast("演示模式不支持独立窗口");
      return;
    }
    const response = await sendRuntime({ type: "POPUP_OPEN_WINDOW" });
    if (response.ok) window.close();
    else setNotice("独立窗口没有打开成功，可在浏览器窗口里重试。", true);
  }, [previewModeRef, setNotice, showToast]);

  /** 侧栏切回工具栏普通弹窗（popup），不是独立窗口 */
  const openPopup = useCallback(() => {
    if (previewModeRef.current) {
      showToast("演示模式：当前即为弹窗布局");
      return;
    }
    if (detectShellMode() !== "sidebar") {
      showToast("已在弹窗中");
      return;
    }

    // 先在用户手势里打开弹窗（勿先 await，否则可能丢掉 gesture）
    let openAttempt: Promise<void> | null = null;
    try {
      if (hasChromeRuntime() && chrome.action?.openPopup) {
        openAttempt = Promise.resolve(chrome.action.openPopup()).then(() => undefined);
      }
    } catch {
      openAttempt = null;
    }

    // 并行关闭侧栏（Chrome 141+）；失败可忽略
    try {
      if (hasChromeRuntime() && chrome.windows?.getCurrent) {
        chrome.windows.getCurrent((win) => {
          void chrome.runtime.lastError;
          const windowId = win?.id;
          const closer = (
            chrome.sidePanel as
              | { close?: (opts: { windowId: number }) => Promise<void> }
              | undefined
          )?.close;
          if (windowId && typeof closer === "function") {
            void closer.call(chrome.sidePanel, { windowId }).catch(() => {});
          }
        });
      }
    } catch {
      /* noop */
    }

    void (async () => {
      if (openAttempt) {
        try {
          await openAttempt;
          return;
        } catch {
          /* 回退到后台 */
        }
      }
      const response = await sendRuntime({ type: "POPUP_OPEN_POPUP" });
      if (!response.ok) {
        showToast("请点击工具栏扩展图标打开弹窗");
      }
    })();
  }, [previewModeRef, showToast]);

  const switchSurface = useCallback(async () => {
    if (previewModeRef.current) {
      showToast("演示模式不支持切换打开形态");
      return;
    }
    const mode = detectShellMode();
    if (mode === "home") {
      // 多列首页里点「打开侧栏」只呼出侧栏，不关闭当前首页标签，也不改写默认打开形态。
      const response = await requestSidebar();
      if (!response.ok) {
        setNotice("侧栏没有马上打开，请点一次工具栏上的扩展图标。", true);
      }
      return;
    }
    const next = mode === "sidebar" ? "popup" : "sidebar";
    const nextSettings: Settings = { ...settings, surface: next };

    if (next === "sidebar") {
      // 点击当帧就发消息，后台同步 open。先 await 查窗口会丢掉用户手势。
      const opening = requestSidebar();
      await storageSet({ settings: nextSettings });
      setState((s) => ({ ...s, settings: nextSettings }));
      const response = await opening;
      if (response.ok) {
        window.close();
        return;
      }
      setNotice("侧栏没有马上打开。请再点一次工具栏上的扩展图标。", true);
      return;
    }

    try {
      if (hasChromeRuntime() && chrome.action?.setPopup) {
        await chrome.action.setPopup({ popup: "popup.html" });
      }
    } catch {
      /* 后台会按设置再写一次 */
    }
    let opened = false;
    try {
      if (hasChromeRuntime() && chrome.action?.openPopup) {
        await chrome.action.openPopup();
        opened = true;
      }
    } catch {
      opened = false;
    }
    await storageSet({ settings: nextSettings });
    setState((s) => ({ ...s, settings: nextSettings }));
    if (!opened) showToast("已改为弹窗，点击扩展图标打开");
  }, [previewModeRef, requestSidebar, setNotice, setState, settings, showToast]);

  const openSidebar = useCallback(async () => {
    if (previewModeRef.current) {
      showToast("演示模式不支持侧栏");
      return;
    }
    if (detectShellMode() === "sidebar") {
      showToast("已在侧栏中");
      return;
    }
    const response = await requestSidebar();
    if (response.ok) window.close();
    else setNotice("侧栏没有打开。请点一次工具栏上的扩展图标。", true);
  }, [previewModeRef, requestSidebar, setNotice, showToast]);

  // 设置里的形态与当前页面不一致时关掉当前页，保证 popup 与 sidebar 不同时存在
  useEffect(() => {
    if (!shellReady || !hasChromeRuntime() || previewModeRef.current) return;
    const surface = settings.surface === "popup" ? "popup" : "sidebar";
    const mode = detectShellMode();
    if (mode === "window" || mode === "home") return;
    if (mode === "popup" && surface === "sidebar") {
      window.close();
      return;
    }
    if (mode === "sidebar" && surface === "popup") {
      chrome.windows.getCurrent((win) => {
        void chrome.runtime.lastError;
        const windowId = win?.id;
        const close = (
          chrome.sidePanel as { close?: (opts: { windowId: number }) => Promise<void> } | undefined
        )?.close;
        if (windowId && typeof close === "function") {
          void close.call(chrome.sidePanel, { windowId }).catch(() => {});
        }
      });
    }
  }, [previewModeRef, settings.surface, shellReady]);

  return { requestSidebar, openWindow, openPopup, switchSurface, openSidebar };
}
