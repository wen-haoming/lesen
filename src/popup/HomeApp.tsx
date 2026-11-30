import { useCallback, useEffect, useRef, useState } from "react";
import { Toaster } from "@/components/ui/sonner";
import { FEED_ALL, feedKey, parseFeedKey } from "@/lib/config";
import { mergeAppearance, resolveColorScheme } from "@/lib/appearance";
import { useOwlivoAccount } from "@/hooks/useOwlivoAccount";
import { useReader } from "@/hooks/useReader";
import { useSubscriptionBackup } from "@/hooks/useSubscriptionBackup";
import type { SharedReader } from "./ReaderApp";
import { cn } from "@/lib/utils";
import { AddSourceDialog, type PickerPlatform } from "./components/AddSourceDialog";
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
  const [squareRefreshing, setSquareRefreshing] = useState(false);
  const owlivoAuth = useOwlivoAccount(!reader.state.previewMode);
  const homeInitialRefreshDoneRef = useRef(false);

  useEffect(() => {
    const onBusy = (event: Event) => {
      const detail = (event as CustomEvent<{ busy?: boolean }>).detail;
      setSquareRefreshing(Boolean(detail?.busy));
    };
    window.addEventListener("owlivo:square-busy", onBusy);
    return () => window.removeEventListener("owlivo:square-busy", onBusy);
  }, []);

  useEffect(() => {
    if (reader.state.previewMode || !reader.feedList.length || homeInitialRefreshDoneRef.current) {
      return;
    }
    homeInitialRefreshDoneRef.current = true;
    void reader.refresh({ maxAgeMs: 2 * 60 * 1000, feedKey: FEED_ALL });
  }, [reader.feedList.length, reader.refresh, reader.state.previewMode]);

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
        onOpenSettings={() => {
          setSettingsSection("appearance");
          setSettingsOpen(true);
        }}
        onOpenAccount={() => {
          setSettingsSection("account");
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
          readerMode === "subscriptions"
            ? () => void reader.refresh({ feedKey: FEED_ALL })
            : () => window.dispatchEvent(new Event("owlivo-refresh-square-hot"))
        }
        refreshing={readerMode === "subscriptions" ? reader.state.refreshing : squareRefreshing}
        shellMode={reader.shellMode}
        onSwitchSurface={() => void reader.switchSurface()}
        homeScrollSyncEnabled={readerMode === "subscriptions" ? syncHomeScroll : undefined}
        onToggleHomeScrollSync={
          readerMode === "subscriptions"
            ? () => setSyncHomeScroll((enabled) => !enabled)
            : undefined
        }
      />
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
