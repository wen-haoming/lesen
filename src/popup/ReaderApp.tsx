import { createContext, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/sonner";
import { mergeAppearance, resolveColorScheme } from "@/lib/appearance";
import { FEED_ALL, feedKey, parseFeedKey } from "@/lib/config";
import { useExtensionUpdate } from "@/hooks/useExtensionUpdate";
import { useOwlivoAccount } from "@/hooks/useOwlivoAccount";
import { useReader } from "@/hooks/useReader";
import { useSubscriptionBackup } from "@/hooks/useSubscriptionBackup";
import { cn } from "@/lib/utils";
import { AddSourceDialog, AddSourcePanel, type PickerPlatform } from "./components/AddSourceDialog";
import { SettingsDialog, type SettingsSection } from "./components/SettingsDialog";
import { openHomePage } from "@/lib/home-page";
import { FollowingFeedBoard } from "./components/FollowingFeedBoard";
import { ReaderHeader, initialReaderMode, type ReaderMode } from "./components/ReaderHeader";
import { SquareBoard } from "./components/SquareBoard";
import { SourceStrip } from "./components/SourceStrip";
import { Timeline } from "./components/Timeline";

type Reader = ReturnType<typeof useReader>;
export type RuntimeRequest = (message: Record<string, unknown>) => Promise<any>;
export type SharedReader = Reader & {
  shellMode: Reader["shellMode"];
  /** Host integrations may provide honest, actionable limitations instead of Chrome-only behavior. */
  capabilities?: { message?: string; runtimeRequest?: RuntimeRequest; showSingleSourceAvatars?: boolean };
};

export const RuntimeRequestContext = createContext<RuntimeRequest | undefined>(undefined);

const DevPreviewChrome = import.meta.env.DEV
  ? lazy(() => import("./components/DevPreviewChrome").then((m) => ({ default: m.DevPreviewChrome })))
  : null;

function isDevPreviewTools(): boolean {
  if (!import.meta.env.DEV) return false;
  try { return new URLSearchParams(location.search).get("demoTools") === "1"; } catch { return false; }
}

export function ReaderApp({ reader }: { reader: SharedReader }) {
  const [readerMode, setReaderMode] = useState<ReaderMode>(initialReaderMode);
  const [addOpen, setAddOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("appearance");
  const [scrollToTopToken, setScrollToTopToken] = useState(0);
  const [feedRefreshing, setFeedRefreshing] = useState(false);
  const [squareRefreshing, setSquareRefreshing] = useState(false);
  const [batchAdding, setBatchAdding] = useState(false);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const owlivoAuth = useOwlivoAccount(!reader.state.previewMode);
  const extensionUpdate = useExtensionUpdate(!reader.state.previewMode);
  const updateToastShownRef = useRef<string | null>(null);

  useEffect(() => {
    const notice = extensionUpdate.justUpdated;
    if (!notice || updateToastShownRef.current === notice.version) return;
    updateToastShownRef.current = notice.version;
    toast(`已更新至 v${notice.version}`, {
      action: {
        label: "查看更新",
        onClick: () => {
          setSettingsSection("about");
          setSettingsOpen(true);
        },
      },
    });
  }, [extensionUpdate.justUpdated]);
  const hydrated = reader.shellReady !== false;
  const hasSources = reader.feedList.length > 0;
  const canPickSources = true;
  const showHomeAddPanel = hydrated && (!hasSources || batchAdding) && canPickSources;

  useEffect(() => {
    if (reader.state.openAddDialog && hasSources) setAddOpen(true);
  }, [reader.state.openAddDialog, reader.state.demoMode, hasSources]);
  useEffect(() => {
    if (!showHomeAddPanel) return;
    void reader.probeSessions(true);
  }, [showHomeAddPanel, reader.probeSessions]);
  useEffect(() => {
    const onSquareBusy = (event: Event) => {
      const detail = (event as CustomEvent<{ busy?: boolean }>).detail;
      setSquareRefreshing(Boolean(detail?.busy));
    };
    const onFeedBusy = (event: Event) => {
      const detail = (event as CustomEvent<{ busy?: boolean }>).detail;
      setFeedRefreshing(Boolean(detail?.busy));
    };
    window.addEventListener("owlivo:square-busy", onSquareBusy);
    window.addEventListener("owlivo:feed-busy", onFeedBusy);
    return () => {
      window.removeEventListener("owlivo:square-busy", onSquareBusy);
      window.removeEventListener("owlivo:feed-busy", onFeedBusy);
    };
  }, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.toLowerCase() !== "r") return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      if (readerMode === "feed") window.dispatchEvent(new Event("owlivo-refresh-following-feed"));
      else if (readerMode === "subscriptions") void reader.refresh();
      else window.dispatchEvent(new Event("owlivo-refresh-square-hot"));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [reader.refresh, readerMode]);

  const activateFeed = useCallback(async (key: string) => {
    const currentKey = reader.isAllFeed ? FEED_ALL : reader.activeFeedKey;
    if (key !== currentKey) await reader.selectFeed(key, { skipLoad: true });
    else setScrollToTopToken((token) => token + 1);
    void reader.refresh({ maxAgeMs: 2 * 60 * 1000, feedKey: key });
  }, [reader.activeFeedKey, reader.isAllFeed, reader.refresh, reader.selectFeed]);
  const loadMoreDone = useMemo(() => {
    const keys = reader.isAllFeed ? reader.feedList.map((p) => p.key) : [reader.activeFeedKey];
    return keys.length > 0 && keys.every((key) => reader.state.timelinePaging[key]?.done);
  }, [reader.activeFeedKey, reader.feedList, reader.isAllFeed, reader.state.timelinePaging]);
  useEffect(() => {
    if (reader.state.settings.query) reader.setQuery("");
  }, [reader.setQuery, reader.state.settings.query]);

  const statusLine = [reader.countLabel, reader.syncLabel].filter(Boolean).join(" · ");
  const showDevChrome = Boolean(import.meta.env.DEV && reader.state.previewMode && DevPreviewChrome);

  const adoptSource = useCallback(async (
    candidate: { platform: PickerPlatform; id: string; name?: string; avatar?: string },
    opts?: { deferRefresh?: boolean; silentToast?: boolean; batch?: boolean },
  ) => {
    const input = candidate.platform === "x" ? "@" + candidate.id
      : candidate.platform === "weibo" ? "https://weibo.com/u/" + candidate.id
        : String(candidate.id);
    const result = await reader.addSource(
      input,
      {
        id: String(candidate.id), name: candidate.name, avatar: candidate.avatar,
        platform: candidate.platform,
      },
      { silentToast: opts?.silentToast, batch: opts?.batch },
    );
    if (result.ok && result.source && !opts?.deferRefresh) {
      await activateFeed(feedKey(result.source));
    }
    if (!result.ok) {
      const map: Record<string, string> = {
        PROFILE_MISMATCH: "无法确认该用户身份（返回资料与所选不一致），未添加",
        HINT_MISMATCH: "候选信息与目标不一致，未添加",
        NOT_LOGGED_IN: candidate.platform === "weibo" ? "添加微博信息源需要先登录微博" : "添加雪球信息源需要先登录雪球",
      };
      reader.setNotice(map[result.error || ""] || result.error || "添加失败", true);
    }
    return result;
  }, [activateFeed, reader.addSource, reader.setNotice]);
  const handleBatchAdopted = useCallback((addedKeys: string[]) => {
    if (!addedKeys.length) return;
    // 批量添加时切到聚合流，并按平台限额首批仅拉取少量源（每平台最多 2 个、总计最多 3 个），
    // 避免同时触发大量请求导致平台风控；其余信息源点击头像或手动刷新即可按需读取。
    const perPlatform = new Map<string, number>();
    const initialKeys: string[] = [];
    for (const key of addedKeys) {
      if (initialKeys.length >= 3) break;
      const platform = parseFeedKey(key).platform;
      const count = perPlatform.get(platform) || 0;
      if (count >= 2) continue;
      perPlatform.set(platform, count + 1);
      initialKeys.push(key);
    }
    void reader.selectFeed(FEED_ALL, { skipLoad: true });
    if (initialKeys.length) {
      void reader.refresh({ maxAgeMs: 2 * 60 * 1000, feedKeys: initialKeys });
    }
    reader.showToast(
      addedKeys.length > initialKeys.length
        ? `已添加 ${addedKeys.length} 个信息源；为避免风控已先拉取前 ${initialKeys.length} 个，其余点头像按需读取`
        : `已添加 ${addedKeys.length} 个信息源，正在逐个读取动态`,
    );
  }, [reader.refresh, reader.selectFeed, reader.showToast]);
  const refreshPickerPlatform = useCallback((platform: PickerPlatform) => {
    if (platform === "xueqiu") { void reader.retryAccount(); void reader.probeSessions(true); return; }
    void reader.probeSessions(true, { refreshXueqiuAccount: false });
  }, [reader.probeSessions, reader.retryAccount]);
  const { exportSubscriptions, importSubscriptions, copyShareText } = useSubscriptionBackup(
    reader.state.sources,
    reader.importSources,
  );
  const toastTheme = resolveColorScheme(mergeAppearance(reader.state.settings).colorScheme);
  const loginNotices = { onLoginXueqiu: reader.openXueqiuLogin, onLoginX: reader.openXLogin, onLoginWeibo: reader.openWeiboLogin };
  const pickerProps = {
    sources: reader.state.sources, following: reader.state.following, status: reader.state.status,
    platformSessions: reader.state.platformSessions, initialTab: reader.state.addPickerTab,
    onAdopt: adoptSource, onBatchComplete: handleBatchAdopted, onRemoveSubscribed: (key: string) => reader.removeSource(key),
    onSearchX: reader.searchXUsers, onSearchUsers: reader.searchUsers,
    onLoadXFollowing: reader.loadXFollowing, onLoadWeiboFollowing: reader.loadWeiboFollowing,
    ...loginNotices,
    onRetry: () => { void reader.retryAccount(); void reader.probeSessions(true); }, onRefreshPlatform: refreshPickerPlatform,
  };
  return (
    <RuntimeRequestContext.Provider value={reader.capabilities?.runtimeRequest}>
    <div className="app relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-background">
      <div id="reader-portal" className="pointer-events-none absolute inset-0 z-[60]" />
      <Toaster position="bottom-center" theme={toastTheme} richColors={false} closeButton={false} />
      {reader.capabilities?.message ? <div className="sr-only" role="status">{reader.capabilities.message}</div> : null}
      {showDevChrome && DevPreviewChrome ? <Suspense fallback={null}><DevPreviewChrome demoMode={reader.state.demoMode} showTools={isDevPreviewTools()} onChange={reader.applyDemoFixture} /></Suspense> : null}
      <ReaderHeader mode={readerMode} onModeChange={setReaderMode}
        account={owlivoAuth.account}
        version={extensionUpdate.version}
        hasUpdateNotice={extensionUpdate.hasUpdateNotice}
        pendingUpdateVersion={extensionUpdate.pendingVersion}
        onOpenSettings={() => { setSettingsSection(extensionUpdate.hasUpdateNotice ? "about" : "appearance"); setSettingsOpen(true); }}
        onOpenAccount={() => { setSettingsSection("account"); setSettingsOpen(true); }}
        onOpenAbout={() => { setSettingsSection("about"); setSettingsOpen(true); }}
        onOpenHome={openHomePage}
        onRefresh={readerMode === "feed" ? () => window.dispatchEvent(new Event("owlivo-refresh-following-feed")) : readerMode === "subscriptions" ? () => void reader.refresh() : () => window.dispatchEvent(new Event("owlivo-refresh-square-hot"))}
        refreshing={readerMode === "feed" ? feedRefreshing : readerMode === "subscriptions" ? reader.state.refreshing : squareRefreshing} shellMode={reader.shellMode} onSwitchSurface={() => void reader.switchSurface()} />
      {extensionUpdate.pendingVersion && !updateBannerDismissed ? (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-primary/20 bg-primary/[0.06] px-3.5 py-1.5 text-[11px] text-foreground"
        >
          <span className="truncate">
            新版本 <strong className="font-semibold tabular-nums">v{extensionUpdate.pendingVersion}</strong> 已就绪
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="rounded-md bg-primary px-2 py-0.5 text-[10.5px] font-medium text-primary-foreground transition-opacity hover:opacity-90"
              onClick={extensionUpdate.applyUpdate}
            >
              立即重启
            </button>
            <button
              type="button"
              className="text-[10.5px] text-muted-foreground hover:text-foreground"
              aria-label="暂不更新"
              onClick={() => setUpdateBannerDismissed(true)}
            >
              稍后
            </button>
          </div>
        </div>
      ) : null}
      <div className={cn("min-h-0 min-w-0 flex-1 flex-col", readerMode === "feed" ? "flex" : "hidden")} aria-hidden={readerMode !== "feed"}>
        <FollowingFeedBoard reader={reader} active={readerMode === "feed"} />
      </div>
      <div className={cn("min-h-0 min-w-0 flex-1 flex-col", readerMode === "subscriptions" ? "flex" : "hidden")} aria-hidden={readerMode !== "subscriptions"}>
        <div className="relative z-10 shrink-0 bg-background">
          <SourceStrip feedList={reader.feedList} activeFeedKey={reader.activeFeedKey} isAllFeed={reader.isAllFeed}
            refreshing={reader.state.refreshing} timelines={reader.state.timelines} timelineAck={reader.state.timelineAck}
            syncLabel={reader.syncLabel} onSelectAll={() => void activateFeed(FEED_ALL)} onSelectFeed={(key) => void activateFeed(key)}
            onRemoveFeed={(key) => void reader.removeSource(key)} onReorderFeed={(fromKey, toKey) => void reader.reorderSources(fromKey, toKey)} onAdd={() => { if (showHomeAddPanel) return; setAddOpen(true); void reader.probeSessions(true); }} />
          <div className="sr-only" aria-live="polite">{reader.state.notice ? "" : statusLine}</div>
          {reader.state.notice ? <Alert className="mx-4 mb-1 shrink-0 border-0 bg-muted/60 px-2.5 py-1 text-[10.5px] leading-[1.5] [&>svg]:hidden" role="status" aria-live="polite"><AlertDescription className="text-[10.5px] text-muted-foreground">{reader.state.notice}</AlertDescription></Alert> : null}
          <div aria-hidden="true" className="reader-chrome-fade pointer-events-none absolute inset-x-0 bottom-0 h-3 translate-y-full" />
        </div>
        {!hydrated ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 py-3" aria-busy="true" aria-label="正在加载订阅">
            <div className="space-y-2 rounded-xl border border-border/60 bg-surface p-3">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-4/5" />
            </div>
            <div className="space-y-2 rounded-xl border border-border/60 bg-surface p-3">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          </div>
        ) : showHomeAddPanel ? <AddSourcePanel active variant="page" {...pickerProps} onBatchStateChange={setBatchAdding} onImportSubscriptions={importSubscriptions} onSelectSubscribed={(key) => void reader.selectFeed(key)} /> :
          <Timeline posts={reader.visiblePosts} feedList={reader.feedList} timelines={reader.state.timelines} activeFeedKey={reader.activeFeedKey} isAllFeed={reader.isAllFeed}
            query={reader.state.settings.query} density={reader.state.settings.density} translateEnabled={reader.state.settings.translateX !== false}
            showSingleSourceAvatars={reader.capabilities?.showSingleSourceAvatars === true}
            loadingMore={reader.state.loadingMore} refreshing={reader.state.refreshing} loadMoreDone={loadMoreDone} timelineError={reader.state.timelineError}
            onOpen={reader.openPost} onScrollNearEnd={() => void reader.maybeLoadMore()} scrollToTopToken={scrollToTopToken}
            timelineFresh={reader.state.timelineFresh} onAcknowledgeLatest={reader.acknowledgeLatest} surface="reader" persistPositions={!reader.state.previewMode} />}
      </div>
      <div className={cn("min-h-0 min-w-0 flex-1 flex-col", readerMode === "square" ? "flex" : "hidden")} aria-hidden={readerMode !== "square"}><SquareBoard reader={reader} active={readerMode === "square"} /></div>
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} settings={reader.state.settings} onChange={reader.updateReaderPrefs}
        onExportSubscriptions={exportSubscriptions} onImportSubscriptions={importSubscriptions} onCopyShareText={copyShareText}
        extensionUpdate={{
          version: extensionUpdate.version,
          pendingVersion: extensionUpdate.pendingVersion,
          justUpdated: extensionUpdate.justUpdated,
          checking: extensionUpdate.checking,
          checkFeedback: extensionUpdate.checkFeedback,
          onCheckForUpdate: extensionUpdate.checkForUpdate,
          onApplyUpdate: extensionUpdate.applyUpdate,
          onAcknowledgeUpdated: extensionUpdate.acknowledgeUpdated,
        }}
        initialSection={settingsSection} onOpenHome={openHomePage} />
      {hasSources ? <AddSourceDialog open={addOpen} onOpenChange={(open) => { setAddOpen(open); if (open) void reader.probeSessions(true); }}
        {...pickerProps} onSelectSubscribed={(key) => { setAddOpen(false); void reader.selectFeed(key); }} /> : null}
    </div>
    </RuntimeRequestContext.Provider>
  );
}

export function App() { return <ReaderApp reader={useReader()} />; }
