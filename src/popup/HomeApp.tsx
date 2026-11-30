import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { FEED_ALL, feedKey, parseFeedKey } from "@/lib/config";
import { mergeAppearance, resolveColorScheme } from "@/lib/appearance";
import { useExtensionUpdate } from "@/hooks/useExtensionUpdate";
import { useOwlivoAccount } from "@/hooks/useOwlivoAccount";
import { useReader } from "@/hooks/useReader";
import { useSubscriptionBackup } from "@/hooks/useSubscriptionBackup";
import type { SharedReader } from "./ReaderApp";
import { cn } from "@/lib/utils";
import { AddSourceDialog, type PickerPlatform } from "./components/AddSourceDialog";
import { FollowingFeedBoard } from "./components/FollowingFeedBoard";
import { HomeBoard } from "./components/HomeBoard";
import { SettingsDialog, type SettingsSection } from "./components/SettingsDialog";
import { ReaderHeader, initialReaderMode, type ReaderMode } from "./components/ReaderHeader";
import { SquareBoard } from "./components/SquareBoard";

export function HomeApp() {
  const reader = useReader();
  return <SharedHomeApp reader={reader} />;
}

export function SharedHomeApp({ reader }: { reader: SharedReader }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("appearance");
  const [addOpen, setAddOpen] = useState(false);
  const [readerMode, setReaderMode] = useState<ReaderMode>(initialReaderMode);
  const [syncHomeScroll, setSyncHomeScroll] = useState(false);
  const [feedRefreshing, setFeedRefreshing] = useState(false);
  const [squareRefreshing, setSquareRefreshing] = useState(false);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const owlivoAuth = useOwlivoAccount(!reader.state.previewMode);
  const extensionUpdate = useExtensionUpdate(!reader.state.previewMode);
  const homeInitialRefreshDoneRef = useRef(false);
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
    if (
      readerMode !== "subscriptions" ||
      reader.state.previewMode ||
      !reader.feedList.length ||
      homeInitialRefreshDoneRef.current
    ) {
      return;
    }
    homeInitialRefreshDoneRef.current = true;
    void reader.refresh({ maxAgeMs: 2 * 60 * 1000, feedKey: FEED_ALL });
  }, [readerMode, reader.feedList.length, reader.refresh, reader.state.previewMode]);

  const adoptSource = useCallback(
    async (
      candidate: { platform: PickerPlatform; id: string; name?: string; avatar?: string },
      opts?: { deferRefresh?: boolean; silentToast?: boolean; batch?: boolean },
    ) => {
      const input =
        candidate.platform === "x"
          ? "@" + candidate.id
          : candidate.platform === "weibo"
            ? "https://weibo.com/u/" + candidate.id
            : String(candidate.id);
      const result = await reader.addSource(
        input,
        {
          id: String(candidate.id),
          name: candidate.name,
          avatar: candidate.avatar,
          platform: candidate.platform,
        },
        { silentToast: opts?.silentToast, batch: opts?.batch },
      );
      if (result.ok && result.source && !opts?.deferRefresh) {
        void reader.refresh({ maxAgeMs: 2 * 60 * 1000, feedKey: feedKey(result.source) });
      }
      return result;
    },
    [reader.addSource, reader.refresh],
  );
  const handleBatchAdopted = useCallback(
    (addedKeys: string[]) => {
      if (!addedKeys.length) return;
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
      if (initialKeys.length) {
        void reader.refresh({ maxAgeMs: 2 * 60 * 1000, feedKeys: initialKeys });
      }
      reader.showToast(
        addedKeys.length > initialKeys.length
          ? `已添加 ${addedKeys.length} 个信息源；为避免风控已先拉取前 ${initialKeys.length} 个，其余可按需刷新`
          : `已添加 ${addedKeys.length} 个信息源，正在逐个读取动态`,
      );
    },
    [reader.refresh, reader.showToast],
  );
  const refreshPickerPlatform = useCallback(
    (platform: PickerPlatform) => {
      if (platform === "xueqiu") {
        void reader.retryAccount();
        void reader.probeSessions(true);
        return;
      }
      void reader.probeSessions(true, { refreshXueqiuAccount: false });
    },
    [reader.probeSessions, reader.retryAccount],
  );

  const { exportSubscriptions, importSubscriptions, copyShareText } = useSubscriptionBackup(
    reader.state.sources,
    reader.importSources,
  );

  const toastTheme = resolveColorScheme(mergeAppearance(reader.state.settings).colorScheme);
  return (
    <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-background">
      <div id="reader-portal" className="pointer-events-none absolute inset-0 z-[60]" />
      <Toaster position="bottom-center" theme={toastTheme} richColors={false} closeButton={false} />
      <ReaderHeader
        mode={readerMode}
        onModeChange={setReaderMode}
        account={owlivoAuth.account}
        version={extensionUpdate.version}
        hasUpdateNotice={extensionUpdate.hasUpdateNotice}
        pendingUpdateVersion={extensionUpdate.pendingVersion}
        onOpenSettings={() => {
          setSettingsSection(extensionUpdate.hasUpdateNotice ? "about" : "appearance");
          setSettingsOpen(true);
        }}
        onOpenAccount={() => {
          setSettingsSection("account");
          setSettingsOpen(true);
        }}
        onOpenAbout={() => {
          setSettingsSection("about");
          setSettingsOpen(true);
        }}
        onAddSource={
          readerMode === "subscriptions"
            ? () => {
                setAddOpen(true);
                void reader.probeSessions(true);
              }
            : undefined
        }
        onRefresh={
          readerMode === "feed"
            ? () => window.dispatchEvent(new Event("owlivo-refresh-following-feed"))
            : readerMode === "subscriptions"
              ? () => void reader.refresh({ feedKey: FEED_ALL })
              : () => window.dispatchEvent(new Event("owlivo-refresh-square-hot"))
        }
        refreshing={
          readerMode === "feed"
            ? feedRefreshing
            : readerMode === "subscriptions"
              ? reader.state.refreshing
              : squareRefreshing
        }
        shellMode={reader.shellMode}
        onSwitchSurface={() => void reader.switchSurface()}
        homeScrollSyncEnabled={
          readerMode === "feed" || readerMode === "subscriptions" ? syncHomeScroll : undefined
        }
        onToggleHomeScrollSync={
          readerMode === "feed" || readerMode === "subscriptions"
            ? () => setSyncHomeScroll((enabled) => !enabled)
            : undefined
        }
      />
      {extensionUpdate.pendingVersion && !updateBannerDismissed ? (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-primary/20 bg-primary/[0.06] px-4 py-1.5 text-[11.5px] text-foreground"
        >
          <span className="truncate">
            发现新版本 <strong className="font-semibold tabular-nums">v{extensionUpdate.pendingVersion}</strong>，重启扩展即可生效
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="rounded-md bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground transition-opacity hover:opacity-90"
              onClick={extensionUpdate.applyUpdate}
            >
              立即重启
            </button>
            <button
              type="button"
              className="text-[11px] text-muted-foreground hover:text-foreground"
              aria-label="暂不更新"
              onClick={() => setUpdateBannerDismissed(true)}
            >
              稍后
            </button>
          </div>
        </div>
      ) : null}
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col",
          readerMode === "feed" ? "flex" : "hidden",
        )}
        aria-hidden={readerMode !== "feed"}
      >
        <FollowingFeedBoard reader={reader} active={readerMode === "feed"} syncScroll={syncHomeScroll} />
      </div>
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col",
          readerMode === "subscriptions" ? "flex" : "hidden",
        )}
        aria-hidden={readerMode !== "subscriptions"}
      >
        <HomeBoard reader={reader} syncScroll={syncHomeScroll} />
      </div>
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col",
          readerMode === "square" ? "flex" : "hidden",
        )}
        aria-hidden={readerMode !== "square"}
      >
        <SquareBoard reader={reader} active={readerMode === "square"} />
      </div>
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={reader.state.settings}
        onChange={reader.updateReaderPrefs}
        onExportSubscriptions={exportSubscriptions}
        onImportSubscriptions={importSubscriptions}
        onCopyShareText={copyShareText}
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
        initialSection={settingsSection}
      />
      <AddSourceDialog
        open={addOpen}
        onOpenChange={(open) => {
          setAddOpen(open);
          if (open) void reader.probeSessions(true);
        }}
        sources={reader.state.sources}
        following={reader.state.following}
        status={reader.state.status}
        platformSessions={reader.state.platformSessions}
        initialTab={reader.state.addPickerTab}
        onAdopt={adoptSource}
        onBatchComplete={handleBatchAdopted}
        onRemoveSubscribed={(key) => reader.removeSource(key)}
        onSearchX={reader.searchXUsers}
        onSearchUsers={reader.searchUsers}
        onLoadXFollowing={reader.loadXFollowing}
        onLoadWeiboFollowing={reader.loadWeiboFollowing}
        onLoginXueqiu={reader.openXueqiuLogin}
        onLoginX={reader.openXLogin}
        onLoginWeibo={reader.openWeiboLogin}
        onRetry={() => {
          void reader.retryAccount();
          void reader.probeSessions(true);
        }}
        onRefreshPlatform={refreshPickerPlatform}
        onSelectSubscribed={() => setAddOpen(false)}
      />
    </div>
  );
}
