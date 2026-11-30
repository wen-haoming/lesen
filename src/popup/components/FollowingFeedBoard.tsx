import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  type UIEvent,
  type WheelEvent,
} from "react";
import { Check, ChevronDown, LayoutList, LogIn, Plus, RefreshCw, Search, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { useReader } from "@/hooks/useReader";
import { useFollowingFeed } from "@/hooks/useFollowingFeed";
import { useFollowingAuthorTimeline } from "@/hooks/useFollowingAuthorTimeline";
import { FEED_ALL, feedKey, sanitizeHomeOrder, type FeedPerson } from "@/lib/config";
import {
  DEFAULT_DOCK_SPRING,
  computeDockTargetScale,
  computeDockTransforms,
  computeRevealScrollLeft,
  stepSpring,
  type SpringState,
} from "@/lib/dock-spring";
import {
  FOLLOWING_FEED_PLATFORMS,
  computeFollowingPageSize,
  extractActiveFollowingAuthors,
  filterPostsByAuthor,
  isFollowingFeedPlatform,
  sourceInputForActiveAuthor,
  type ActiveFollowingAuthor,
  type FollowingFeedPlatform,
} from "@/lib/following-feed";
import { platformShort } from "@/lib/format";
import { isHomePagePath } from "@/lib/home-page";
import { detectShellMode } from "@/lib/shell-mode";
import { SOURCE_AVATAR_FULL } from "@/lib/source-strip-layout";
import { cn } from "@/lib/utils";
import { Avatar } from "./Avatar";
import { PlatformLogo } from "./PlatformLogo";
import { Timeline } from "./Timeline";

type Reader = ReturnType<typeof useReader>;

const PLATFORM_STORAGE_KEY = "lesen.following.feed.platform";

function readInitialPlatform(): FollowingFeedPlatform {
  try {
    const saved = localStorage.getItem(PLATFORM_STORAGE_KEY);
    if (isFollowingFeedPlatform(saved)) return saved;
  } catch {
    /* ignore storage errors */
  }
  return "xueqiu";
}

function ScrollPanel({ visible, children }: { visible: boolean; children: ReactNode }) {
  const positions = useRef(new Map<HTMLElement, number>());
  useLayoutEffect(() => {
    if (!visible) return;
    const saved = new Map(positions.current);
    const restore = () => {
      for (const [node, top] of saved) node.scrollTop = top;
    };
    restore();
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [visible]);
  return (
    <div
      className={cn("flex min-h-0 flex-1 flex-col", visible ? "flex" : "hidden")}
      onScrollCapture={(event) => {
        if (visible && event.target instanceof HTMLElement)
          positions.current.set(event.target, event.target.scrollTop);
      }}
    >
      {children}
    </div>
  );
}

export function FollowingFeedBoard({
  reader,
  active = true,
  syncScroll = false,
}: {
  reader: Reader;
  active?: boolean;
  syncScroll?: boolean;
}) {
  const isHome =
    detectShellMode() === "home" ||
    isHomePagePath(typeof location === "undefined" ? "" : location.pathname);
  const [platform, setPlatform] = useState<FollowingFeedPlatform>(readInitialPlatform);
  const [visited, setVisited] = useState<FollowingFeedPlatform[]>(() => [readInitialPlatform()]);

  const homeOrder = useMemo(
    () =>
      sanitizeHomeOrder(reader.state.settings.homeOrder).filter((item): item is FollowingFeedPlatform =>
        isFollowingFeedPlatform(item),
      ),
    [reader.state.settings.homeOrder],
  );

  useEffect(() => {
    if (!active || reader.state.previewMode) return;
    void reader.probeSessions(false);
  }, [active, reader.probeSessions, reader.state.previewMode]);

  const selectPlatform = (item: FollowingFeedPlatform) => {
    setPlatform(item);
    setVisited((prev) => (prev.includes(item) ? prev : [...prev, item]));
    try {
      localStorage.setItem(PLATFORM_STORAGE_KEY, item);
    } catch {
      /* ignore storage errors */
    }
  };

  // 多列首页同步滚动逻辑（与 HomeBoard 保持一致）
  const syncFrameRef = useRef<number | null>(null);
  const syncPendingRef = useRef<{ host: HTMLElement; source: HTMLElement; top: number } | null>(
    null,
  );
  const syncLeaderRef = useRef<HTMLElement | null>(null);
  const syncLeaderUntilRef = useRef(0);
  const syncUnlockTimersRef = useRef<Map<HTMLElement, number>>(new Map());

  useEffect(
    () => () => {
      if (syncFrameRef.current !== null) cancelAnimationFrame(syncFrameRef.current);
      for (const timer of syncUnlockTimersRef.current.values()) window.clearTimeout(timer);
      syncUnlockTimersRef.current.clear();
    },
    [],
  );

  const claimSyncLeader = useCallback(
    (target: EventTarget | null) => {
      if (!syncScroll || !(target instanceof HTMLElement)) return;
      const scroller = target.closest<HTMLElement>('[data-scroll-sync-key="home-feed"]');
      if (!scroller) return;
      syncLeaderRef.current = scroller;
      syncLeaderUntilRef.current = Date.now() + 450;
    },
    [syncScroll],
  );

  const syncHomeScroll = useCallback(
    (event: UIEvent<HTMLElement>) => {
      if (!syncScroll) return;
      const source = (event.target as HTMLElement).closest<HTMLElement>(
        '[data-scroll-sync-key="home-feed"]',
      );
      if (
        !source ||
        source.dataset.syncScrolling === "1" ||
        source.dataset.anchorAdjusting === "1"
      ) {
        return;
      }
      const now = Date.now();
      if (
        syncLeaderRef.current &&
        syncLeaderRef.current !== source &&
        now < syncLeaderUntilRef.current
      ) {
        return;
      }
      syncLeaderRef.current = source;
      syncLeaderUntilRef.current = now + 300;
      syncPendingRef.current = { host: event.currentTarget, source, top: source.scrollTop };
      if (syncFrameRef.current !== null) return;
      syncFrameRef.current = requestAnimationFrame(() => {
        syncFrameRef.current = null;
        const pending = syncPendingRef.current;
        syncPendingRef.current = null;
        if (!pending) return;
        const scrollers = pending.host.querySelectorAll<HTMLElement>(
          '[data-scroll-sync-key="home-feed"]',
        );
        scrollers.forEach((scroller) => {
          if (scroller === pending.source) return;
          const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          const targetTop = Math.min(pending.top, maxTop);
          if (Math.abs(scroller.scrollTop - targetTop) <= 1) return;
          scroller.dataset.syncScrolling = "1";
          scroller.scrollTop = targetTop;
          const prevTimer = syncUnlockTimersRef.current.get(scroller);
          if (prevTimer !== undefined) window.clearTimeout(prevTimer);
          const timer = window.setTimeout(() => {
            delete scroller.dataset.syncScrolling;
            syncUnlockTimersRef.current.delete(scroller);
          }, 150);
          syncUnlockTimersRef.current.set(scroller, timer);
        });
      });
    },
    [syncScroll],
  );

  return (
    <section
      className={cn(
        "h-full min-h-0 flex-1 overflow-hidden bg-background",
        active ? (isHome ? "grid grid-cols-3" : "flex flex-col") : "hidden",
      )}
      aria-label="动态"
      onWheelCapture={isHome ? (event) => claimSyncLeader(event.target) : undefined}
      onPointerDownCapture={isHome ? (event) => claimSyncLeader(event.target) : undefined}
      onTouchStartCapture={isHome ? (event) => claimSyncLeader(event.target) : undefined}
      onScrollCapture={isHome ? syncHomeScroll : undefined}
    >
      {isHome ? (
        homeOrder.map((item) => (
          <FollowingFeedColumn
            key={item}
            platform={item}
            reader={reader}
            active={active}
            isHome
            syncScroll={syncScroll}
          />
        ))
      ) : (
        <>
          <div
            className="flex h-10 shrink-0 items-center gap-1 border-b border-border/70 px-3"
            aria-label="动态平台"
          >
            {FOLLOWING_FEED_PLATFORMS.map((item) => {
              const sessionStatus = reader.state.platformSessions?.[item];
              const loggedIn = sessionStatus === "logged-in";
              return (
                <button
                  key={item}
                  type="button"
                  aria-pressed={platform === item}
                  onClick={() => selectPlatform(item)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] transition-[color,background-color,transform] duration-[150ms] ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:active:scale-100",
                    platform === item
                      ? "bg-accent font-semibold text-accent-foreground"
                      : "text-muted-foreground hover:bg-muted",
                  )}
                >
                  <PlatformLogo platform={item} className="size-3.5" />
                  <span>{platformShort(item)}</span>
                  {loggedIn ? (
                    <span
                      aria-hidden="true"
                      className="size-1.5 rounded-full bg-emerald-500/80"
                      title="已登录"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
          {FOLLOWING_FEED_PLATFORMS.filter((item) => visited.includes(item)).map((item) => (
            <FollowingFeedColumn
              key={item}
              platform={item}
              reader={reader}
              active={active && platform === item}
              hidden={platform !== item}
              isHome={false}
            />
          ))}
        </>
      )}
    </section>
  );
}

function FollowingFeedColumn({
  platform,
  reader,
  active,
  hidden = false,
  isHome,
  syncScroll = false,
}: {
  platform: FollowingFeedPlatform;
  reader: Reader;
  active: boolean;
  hidden?: boolean;
  isHome: boolean;
  syncScroll?: boolean;
}) {
  const preview = reader.state.previewMode;
  const sessionStatus = reader.state.platformSessions?.[platform];
  const columnRef = useRef<HTMLDivElement | null>(null);
  const [viewportHeight, setViewportHeight] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerHeight : 800,
  );
  useEffect(() => {
    const node = columnRef.current;
    if (!node) return;
    const measure = () => {
      const h = node.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 800);
      if (h > 0) setViewportHeight(h);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [active, hidden]);
  const pageSize = useMemo(
    () => computeFollowingPageSize(viewportHeight, reader.state.settings.density || "comfortable"),
    [viewportHeight, reader.state.settings.density],
  );
  const { resource, refresh, loadMore } = useFollowingFeed({
    platform,
    active: active && !hidden,
    previewMode: preview,
    sessionStatus,
    pageSize,
  });

  const [selectedAuthorKey, setSelectedAuthorKey] = useState("");
  const [pinningKey, setPinningKey] = useState("");
  const [scrollToTopToken, setScrollToTopToken] = useState(0);

  const label = platformShort(platform);
  const activeAuthors = useMemo(
    () => extractActiveFollowingAuthors(resource.posts, platform),
    [platform, resource.posts],
  );
  const selectedAuthor = useMemo(
    () => activeAuthors.find((item) => item.key === selectedAuthorKey) ?? null,
    [activeAuthors, selectedAuthorKey],
  );
  useEffect(() => {
    if (selectedAuthorKey && !activeAuthors.some((item) => item.key === selectedAuthorKey)) {
      setSelectedAuthorKey("");
    }
  }, [activeAuthors, selectedAuthorKey]);

  const handleSelectAllAuthors = useCallback(() => {
    if (selectedAuthorKey) setSelectedAuthorKey("");
    else setScrollToTopToken((token) => token + 1);
  }, [selectedAuthorKey]);

  const handleSelectAuthor = useCallback(
    (key: string) => {
      if (key === selectedAuthorKey) setScrollToTopToken((token) => token + 1);
      else setSelectedAuthorKey(key);
    },
    [selectedAuthorKey],
  );

  const filteredFollowingPosts = useMemo(
    () => filterPostsByAuthor(resource.posts, platform, selectedAuthorKey),
    [platform, resource.posts, selectedAuthorKey],
  );
  const authorTimeline = useFollowingAuthorTimeline({
    platform,
    authorId: selectedAuthor?.id || "",
    active: active && !hidden && Boolean(selectedAuthor),
    previewMode: preview,
    seedPosts: filteredFollowingPosts,
  });
  const displayedPosts = selectedAuthor ? authorTimeline.posts : resource.posts;
  const activeLoading = selectedAuthor ? authorTimeline.resource.loading : resource.loading;
  const activeLoadingMore = selectedAuthor
    ? authorTimeline.resource.loadingMore
    : resource.loadingMore;
  const activeError = selectedAuthor ? authorTimeline.resource.error : resource.error;
  const activeNeedsLogin = selectedAuthor
    ? authorTimeline.resource.needsLogin
    : resource.needsLogin;
  const activeRestricted = selectedAuthor
    ? authorTimeline.resource.retryAt > Date.now()
    : resource.retryAt > Date.now();
  const subscribedKeys = useMemo(
    () => new Set(reader.state.sources.map((src) => feedKey(src).toLowerCase())),
    [reader.state.sources],
  );
  const selectedPinned = selectedAuthor
    ? subscribedKeys.has(selectedAuthor.key.toLowerCase())
    : false;

  const handlePinAuthor = useCallback(
    async (author: ActiveFollowingAuthor) => {
      if (pinningKey || subscribedKeys.has(author.key.toLowerCase())) return;
      setPinningKey(author.key);
      try {
        await reader.addSource(sourceInputForActiveAuthor(author), {
          id: author.id,
          name: author.name,
          avatar: author.avatar,
          platform: author.platform,
        });
      } finally {
        setPinningKey("");
      }
    },
    [pinningKey, reader, subscribedKeys],
  );

  const feedKeyValue = `following:${platform}`;
  const feedList = useMemo<FeedPerson[]>(() => {
    if (activeAuthors.length > 0) {
      return activeAuthors.map((author) => ({
        key: author.key,
        id: author.id,
        name: author.name,
        avatar: author.avatar,
        platform: author.platform,
      }));
    }
    return [{ key: feedKeyValue, id: platform, name: `${label}关注动态`, platform }];
  }, [activeAuthors, feedKeyValue, label, platform]);
  const timelines = useMemo(() => {
    if (!resource.attempted) return {};
    const map: Record<string, unknown[]> = { [feedKeyValue]: resource.posts };
    for (const author of activeAuthors) {
      map[author.key] = author.key === selectedAuthorKey ? displayedPosts : resource.posts;
    }
    return map;
  }, [activeAuthors, displayedPosts, feedKeyValue, resource.attempted, resource.posts, selectedAuthorKey]);
  const needsLogin = resource.needsLogin || sessionStatus === "logged-out";

  const onLogin =
    platform === "xueqiu"
      ? reader.openXueqiuLogin
      : platform === "weibo"
        ? reader.openWeiboLogin
        : reader.openXLogin;

  const showLoginEmpty = !preview && resource.posts.length === 0 && !resource.loading && needsLogin;

  return (
    <div
      ref={columnRef}
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col border-r border-border/70 last:border-r-0",
        hidden && "hidden",
      )}
    >
      {isHome ? (
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border/65 px-3">
          <PlatformLogo platform={platform} className="size-3.5 shrink-0" title={label} />
          <h2 className="min-w-0 flex-1 truncate text-[12.5px] font-semibold tracking-[-0.01em]">
            {label}动态
          </h2>
          <span className="text-[10.5px] tabular-nums text-muted-foreground/85">
            {resource.posts.length
              ? `${resource.posts.length} 条`
              : sessionStatus === "logged-out"
                ? "未登录"
                : resource.loading
                  ? "同步中"
                  : "关注流"}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn(
              "size-7 cursor-pointer rounded-[7px] text-muted-foreground hover:text-foreground",
              activeLoading && "bg-primary/12 text-primary disabled:opacity-100",
            )}
            aria-label={selectedAuthor ? `刷新${selectedAuthor.name}的动态` : `刷新${label}动态`}
            title={activeLoading ? "正在同步…" : selectedAuthor ? `刷新${selectedAuthor.name}的动态` : `刷新${label}动态`}
            disabled={activeLoading}
            onClick={() => void (selectedAuthor ? authorTimeline.refresh() : refresh())}
          >
            <RefreshCw
              className={cn("size-3.5", activeLoading && "animate-spin")}
              strokeWidth={activeLoading ? 2.1 : 1.75}
            />
          </Button>
        </div>
      ) : null}

      <ScrollPanel visible={active && !hidden}>
        {preview ? (
          <Empty className="gap-2 border-0 px-8 py-20 md:p-8">
            <EmptyHeader className="gap-2">
              <EmptyMedia
                variant="icon"
                className="mb-0 size-9 rounded-[10px] border border-border/70 bg-muted/60"
              >
                <PlatformLogo platform={platform} className="size-4" />
              </EmptyMedia>
              <EmptyTitle className="mt-1 text-[12px] font-semibold">
                预览模式不提供{label}关注动态
              </EmptyTitle>
              <EmptyDescription className="max-w-[240px] text-[11px] leading-[1.6]">
                在真实浏览器扩展中登录{label}后，即可直接刷自己关注的信息流。
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : showLoginEmpty ? (
          <Empty className="gap-3 border-0 px-8 py-20 md:p-8">
            <EmptyHeader className="gap-2">
              <EmptyMedia
                variant="icon"
                className="mb-0 size-10 rounded-[11px] border border-border/70 bg-muted/60"
              >
                <PlatformLogo platform={platform} className="size-4.5" />
              </EmptyMedia>
              <EmptyTitle className="mt-1 text-[13px] font-semibold tracking-[-0.01em]">
                登录{label}后即可刷关注动态
              </EmptyTitle>
              <EmptyDescription className="max-w-[250px] text-[11.5px] leading-[1.6]">
                直接读取你在浏览器里已登录的{label}原生关注流，无需逐个手动添加作者。
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent className="flex-row justify-center gap-2">
              <Button
                type="button"
                size="sm"
                className="h-8 gap-1.5 rounded-lg px-3.5 text-[11.5px]"
                onClick={() => void onLogin()}
              >
                <LogIn className="size-3.5" strokeWidth={1.85} />
                <span>去登录{label}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 rounded-lg px-3 text-[11.5px]"
                disabled={resource.loading}
                onClick={() => void refresh()}
              >
                已登录，刷新
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <>
            {activeAuthors.length > 0 ? (
              <div className="relative z-10 shrink-0 bg-background">
                <FollowingActiveAuthorsStrip
                  label={label}
                  authors={activeAuthors}
                  selectedAuthorKey={selectedAuthorKey}
                  refreshing={resource.loading}
                  compactPadding={isHome}
                  onSelect={handleSelectAuthor}
                  onClear={handleSelectAllAuthors}
                />
                {selectedAuthor ? (
                  <div
                    className={cn(
                      "flex shrink-0 items-center justify-between gap-2 border-t border-border/50 bg-muted/30 py-1.5 text-[11px]",
                      isHome ? "px-3" : "px-4",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                      <span className="truncate font-medium text-foreground">
                        {selectedAuthor.name}
                      </span>
                      <span className="shrink-0 tabular-nums text-[10.5px]">
                        · {displayedPosts.length} 条
                        {authorTimeline.resource.loading ? " · 加载中…" : ""}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant={selectedPinned ? "ghost" : "secondary"}
                        disabled={selectedPinned || pinningKey === selectedAuthor.key}
                        onClick={() => void handlePinAuthor(selectedAuthor)}
                        className="h-6 gap-1 rounded-md px-2 text-[10.5px]"
                      >
                        {selectedPinned ? (
                          <>
                            <Check className="size-3" strokeWidth={2} />
                            <span>已特别关注</span>
                          </>
                        ) : (
                          <>
                            <Plus className="size-3" strokeWidth={2} />
                            <span>{pinningKey === selectedAuthor.key ? "添加中…" : "特别关注"}</span>
                          </>
                        )}
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label="查看全部活跃动态"
                        title="恢复全部动态"
                        onClick={() => setSelectedAuthorKey("")}
                        className="size-6 rounded-md text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-3" strokeWidth={2} />
                      </Button>
                    </div>
                  </div>
                ) : null}
                <div
                  aria-hidden="true"
                  className="reader-chrome-fade pointer-events-none absolute inset-x-0 bottom-0 h-3 translate-y-full"
                />
              </div>
            ) : null}
            {activeError ? (
              <div className="px-3 pt-2 pb-1">
                <Alert
                  className="flex items-center justify-between gap-2 border border-border/70 bg-muted/55 px-2.5 py-1.5 text-[11px] [&>svg]:hidden"
                  role="status"
                  aria-live="polite"
                >
                  <AlertDescription className="min-w-0 flex-1 text-[11px] text-muted-foreground">
                    {activeError}
                  </AlertDescription>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {activeNeedsLogin ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="h-6 rounded-md px-2 text-[10.5px]"
                        onClick={() => void onLogin()}
                      >
                        登录{label}
                      </Button>
                    ) : null}
                    {!activeRestricted ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 rounded-md px-2 text-[10.5px]"
                        disabled={activeLoading}
                        onClick={() => void (selectedAuthor ? authorTimeline.refresh() : refresh())}
                      >
                        重试
                      </Button>
                    ) : null}
                  </div>
                </Alert>
              </div>
            ) : null}
            <Timeline
              posts={displayedPosts}
              feedList={feedList}
              timelines={timelines}
              activeFeedKey={selectedAuthorKey || FEED_ALL}
              isAllFeed={!selectedAuthorKey}
              query=""
              density={reader.state.settings.density}
              translateEnabled={platform === "x" && reader.state.settings.translateX !== false}
              loadingMore={activeLoadingMore}
              refreshing={activeLoading}
              loadMoreDone={
                selectedAuthor
                  ? authorTimeline.resource.attempted && !authorTimeline.resource.hasMore
                  : !resource.hasMore
              }
              timelineError={{}}
              onOpen={reader.openPost}
              onScrollNearEnd={() => {
                if (selectedAuthor) void authorTimeline.loadMore();
                else void loadMore();
              }}
              scrollToTopToken={scrollToTopToken}
              timelineFresh={{}}
              onAcknowledgeLatest={() => {}}
              surface={isHome ? "home" : "reader"}
              columnPlatform={`following:${platform}`}
              persistPositions={false}
              scrollSyncKey={isHome && syncScroll ? "home-feed" : undefined}
              emptyCopy={{
                noPostsDescription: `暂时没有读取到${label}关注动态，可点上方刷新重试。`,
                loadingLabel: `正在读取${label}关注动态`,
              }}
            />
          </>
        )}
      </ScrollPanel>
    </div>
  );
}

const AVATAR_SIZE = SOURCE_AVATAR_FULL;
const DOCK_SPRING_CONFIG = {
  ...DEFAULT_DOCK_SPRING,
  baseSize: AVATAR_SIZE,
};
const AUTHOR_GRID_COLS = 4;
const AUTHOR_GRID_ROW_HEIGHT = 86;
const AUTHOR_GRID_GAP = 6;
const AUTHOR_GRID_VISIBLE_ROWS = 4;

function authorGridMaxHeight(count: number) {
  const rows = Math.min(AUTHOR_GRID_VISIBLE_ROWS, Math.ceil(count / AUTHOR_GRID_COLS));
  if (rows <= 0) return 0;
  return rows * AUTHOR_GRID_ROW_HEIGHT + (rows - 1) * AUTHOR_GRID_GAP;
}

/**
 * 活跃作者横排（与特别关注 SourceStrip 对齐）：
 * - 固定 28px 头像与 58px 栏高，留足上下空间不裁切蓝环与放大上浮；
 * - 鼠标悬停带 macOS Dock 风格弹簧放大与邻近联动动效；
 * - 横向滚动带左右 16px 边缘渐隐遮罩，点击边缘头像自动平滑探头；
 * - 作者较多时右侧提供「+N ∨」展开面板，支持昵称/ID 搜索。
 */
function FollowingActiveAuthorsStrip({
  label,
  authors,
  selectedAuthorKey,
  refreshing,
  compactPadding = false,
  onSelect,
  onClear,
}: {
  label: string;
  authors: ActiveFollowingAuthor[];
  selectedAuthorKey: string;
  refreshing: boolean;
  compactPadding?: boolean;
  onSelect: (key: string) => void;
  onClear: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef(new Map<string, HTMLDivElement>());
  const authorsRef = useRef(authors);
  authorsRef.current = authors;
  const springsRef = useRef(new Map<string, SpringState>());
  const pointerClientXRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);
  const [scrollState, setScrollState] = useState({
    canLeft: false,
    canRight: false,
    overflows: false,
    hiddenLeft: 0,
    hiddenRight: 0,
  });
  const [cardOpen, setCardOpen] = useState(false);

  const resetDockTransforms = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    pointerClientXRef.current = null;
    lastFrameRef.current = 0;
    for (const spring of springsRef.current.values()) {
      spring.scale = 1;
      spring.velocity = 0;
    }
    for (const node of itemRefs.current.values()) {
      node.style.transform = "";
      node.style.zIndex = "";
    }
  }, []);

  const runDockFrame = useCallback((now: number) => {
    const container = scrollRef.current;
    const items = authorsRef.current;
    if (!container || !items.length) {
      rafIdRef.current = null;
      lastFrameRef.current = 0;
      return;
    }

    const dtSec = lastFrameRef.current ? (now - lastFrameRef.current) / 1000 : 1 / 60;
    lastFrameRef.current = now;

    const clientX = pointerClientXRef.current;
    const pointerX =
      clientX === null
        ? null
        : clientX - container.getBoundingClientRect().left + container.scrollLeft;

    const scales = new Array<number>(items.length);
    let anyMoving = false;

    for (let i = 0; i < items.length; i += 1) {
      const key = items[i].key;
      const node = itemRefs.current.get(key);
      let spring = springsRef.current.get(key);
      if (!spring) {
        spring = { scale: 1, velocity: 0 };
        springsRef.current.set(key, spring);
      }
      const centerX = node ? node.offsetLeft + node.offsetWidth / 2 : Number.NaN;
      const target = computeDockTargetScale(pointerX, centerX, DOCK_SPRING_CONFIG);
      if (stepSpring(spring, target, dtSec, DOCK_SPRING_CONFIG)) {
        anyMoving = true;
      }
      scales[i] = spring.scale;
    }

    const maxLeftPull = container.scrollLeft + 8;
    const transforms = computeDockTransforms(scales, maxLeftPull, DOCK_SPRING_CONFIG);
    const allAtRest = clientX === null && !anyMoving;

    for (let i = 0; i < items.length; i += 1) {
      const node = itemRefs.current.get(items[i].key);
      if (!node) continue;
      if (allAtRest) {
        node.style.transform = "";
        node.style.zIndex = "";
      } else {
        const t = transforms[i];
        node.style.transform = `translate3d(${t.translateX.toFixed(2)}px, ${t.translateY.toFixed(2)}px, 0) scale(${t.scale.toFixed(4)})`;
        node.style.zIndex = t.zIndex > 0 ? String(t.zIndex) : "";
      }
    }

    if (anyMoving) {
      rafIdRef.current = requestAnimationFrame(runDockFrame);
    } else {
      rafIdRef.current = null;
      lastFrameRef.current = 0;
    }
  }, []);

  const ensureDockLoop = useCallback(() => {
    if (rafIdRef.current !== null) return;
    lastFrameRef.current = 0;
    rafIdRef.current = requestAnimationFrame(runDockFrame);
  }, [runDockFrame]);

  const handleDockPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerType !== "mouse") return;
      if (
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ) {
        return;
      }
      pointerClientXRef.current = event.clientX;
      ensureDockLoop();
    },
    [ensureDockLoop],
  );

  const handleDockPointerLeave = useCallback(() => {
    if (pointerClientXRef.current === null) return;
    pointerClientXRef.current = null;
    ensureDockLoop();
  }, [ensureDockLoop]);

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const overflows = maxScroll > 4;
    const canLeft = overflows && el.scrollLeft > 4;
    const canRight = overflows && el.scrollLeft < maxScroll - 4;
    let hiddenLeft = 0;
    let hiddenRight = 0;
    if (overflows) {
      const viewLeft = el.scrollLeft;
      const viewRight = viewLeft + el.clientWidth;
      for (const item of authorsRef.current) {
        const node = itemRefs.current.get(item.key);
        if (!node) continue;
        const center = node.offsetLeft + node.offsetWidth / 2;
        if (center < viewLeft + 4) hiddenLeft += 1;
        else if (center > viewRight - 4) hiddenRight += 1;
      }
    }
    setScrollState((prev) =>
      prev.canLeft === canLeft &&
      prev.canRight === canRight &&
      prev.overflows === overflows &&
      prev.hiddenLeft === hiddenLeft &&
      prev.hiddenRight === hiddenRight
        ? prev
        : { canLeft, canRight, overflows, hiddenLeft, hiddenRight },
    );
  }, []);

  const revealAvatarInStrip = useCallback((key: string) => {
    const el = scrollRef.current;
    const node = itemRefs.current.get(key);
    if (!el || !node) return;
    const nextScrollLeft = computeRevealScrollLeft({
      itemLeft: node.offsetLeft,
      itemWidth: node.offsetWidth,
      scrollLeft: el.scrollLeft,
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
    });
    if (nextScrollLeft !== null) {
      el.scrollTo({ left: nextScrollLeft, behavior: "smooth" });
    }
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateScrollState();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateScrollState);
    observer.observe(el);
    return () => observer.disconnect();
  }, [authors.length, updateScrollState]);

  useEffect(() => {
    const activeKeys = new Set(authors.map((item) => item.key));
    for (const key of springsRef.current.keys()) {
      if (!activeKeys.has(key)) springsRef.current.delete(key);
    }
  }, [authors]);

  useEffect(() => {
    if (!selectedAuthorKey) return;
    revealAvatarInStrip(selectedAuthorKey);
  }, [selectedAuthorKey, revealAvatarInStrip]);

  useEffect(() => resetDockTransforms, [resetDockTransforms]);

  const handleWheel = useCallback((event: WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth + 4) return;
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    }
  }, []);

  const maskStyle = useMemo<CSSProperties | undefined>(() => {
    if (!scrollState.canLeft && !scrollState.canRight) return undefined;
    const leftStop = scrollState.canLeft ? "transparent 0%, black 16px" : "black 0%";
    const rightStop = scrollState.canRight
      ? "black calc(100% - 16px), transparent 100%"
      : "black 100%";
    const gradient = `linear-gradient(to right, ${leftStop}, ${rightStop})`;
    return { maskImage: gradient, WebkitMaskImage: gradient };
  }, [scrollState.canLeft, scrollState.canRight]);

  const showDirectoryTrigger = scrollState.overflows || authors.length > 6;
  const isAllSelected = !selectedAuthorKey;

  return (
    <TooltipProvider delayDuration={280}>
      <div
        className={cn(
          "flex h-[58px] shrink-0 items-center gap-1.5",
          compactPadding ? "px-3" : "px-4",
        )}
      >
        <div
          className="flex min-w-0 flex-1 items-center gap-1 self-stretch"
          role="tablist"
          aria-label={`${label}近期活跃作者`}
          aria-disabled={refreshing ? "true" : "false"}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                role="tab"
                aria-selected={isAllSelected}
                aria-label={`全部${label}动态`}
                data-active={isAllSelected ? "true" : "false"}
                onClick={onClear}
                style={{ width: AVATAR_SIZE, height: AVATAR_SIZE }}
                className={cn(
                  "rail-avatar shrink-0 self-center rounded-full p-0",
                  "bg-foreground/[0.05] text-muted-foreground",
                  "transition-[color,background-color,transform] duration-[180ms] ease-[var(--ease-out)] motion-reduce:transition-none",
                  "hover:scale-[1.1] hover:bg-foreground/[0.08] hover:text-foreground active:scale-95 motion-reduce:hover:scale-100",
                  isAllSelected && "text-foreground",
                )}
              >
                <LayoutList className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={10}>
              全部{label}动态
            </TooltipContent>
          </Tooltip>

          <div
            ref={scrollRef}
            style={maskStyle}
            onScroll={() => {
              updateScrollState();
              if (pointerClientXRef.current !== null) ensureDockLoop();
            }}
            onWheel={handleWheel}
            onPointerMove={handleDockPointerMove}
            onPointerLeave={handleDockPointerLeave}
            onPointerCancel={handleDockPointerLeave}
            className="no-scrollbar relative flex min-w-0 flex-1 items-center gap-2 self-stretch overflow-x-auto px-2.5 py-2.5"
          >
            {authors.map((author) => {
              const selected = selectedAuthorKey === author.key;
              return (
                <Tooltip key={author.key}>
                  <TooltipTrigger asChild>
                    <div
                      ref={(node) => {
                        if (node) itemRefs.current.set(author.key, node);
                        else itemRefs.current.delete(author.key);
                      }}
                      className="relative shrink-0 rounded-full will-change-transform transition-opacity duration-[150ms]"
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        role="tab"
                        aria-selected={selected}
                        aria-label={`${author.name} · 近期 ${author.postCount} 条动态`}
                        data-active={selected ? "true" : "false"}
                        style={{ width: AVATAR_SIZE, height: AVATAR_SIZE }}
                        onClick={() => {
                          onSelect(author.key);
                          revealAvatarInStrip(author.key);
                        }}
                        className={cn(
                          "rail-avatar relative shrink-0 cursor-pointer rounded-full p-0",
                          "transition-[opacity,transform] duration-[120ms] ease-[var(--ease-out)] active:scale-[0.94] motion-reduce:transition-none",
                          selected ? "" : "opacity-90 hover:opacity-100",
                          "[&_[data-slot=avatar-fallback]]:text-[10px]",
                        )}
                      >
                        <Avatar
                          name={author.name}
                          avatar={author.avatar}
                          platform={author.platform}
                        />
                      </Button>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={10}>
                    {author.name} · 近期 {author.postCount} 条
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        </div>

        {showDirectoryTrigger ? (
          <div className="flex shrink-0 items-center gap-0.5">
            <Popover open={cardOpen} onOpenChange={setCardOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={
                    scrollState.hiddenRight > 0
                      ? `右侧还有 ${scrollState.hiddenRight} 位活跃作者未显示，共 ${authors.length} 位，点击展开全部`
                      : `展开全部 ${authors.length} 位活跃作者`
                  }
                  title={
                    scrollState.hiddenRight > 0
                      ? `右侧还有 ${scrollState.hiddenRight} 位 · 共 ${authors.length} 位`
                      : `共 ${authors.length} 位活跃作者`
                  }
                  className={cn(
                    "tnum inline-flex h-7 shrink-0 cursor-pointer items-center gap-0.5 rounded-full px-2 text-[10.5px] font-semibold",
                    "bg-foreground/[0.06] text-muted-foreground",
                    "transition-[color,background-color,transform] duration-[150ms] ease-[var(--ease-out)]",
                    "hover:bg-foreground/[0.11] hover:text-foreground active:scale-[0.95]",
                    "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    cardOpen && "bg-foreground/[0.11] text-foreground",
                  )}
                >
                  <span>
                    {scrollState.hiddenRight > 0 ? `+${scrollState.hiddenRight}` : authors.length}
                  </span>
                  <ChevronDown
                    className={cn(
                      "size-3 transition-transform duration-[160ms] ease-[var(--ease-out)] motion-reduce:transition-none",
                      cardOpen && "rotate-180",
                    )}
                    strokeWidth={2}
                  />
                </button>
              </PopoverTrigger>
              <PopoverContent
                side="bottom"
                align="end"
                sideOffset={6}
                collisionPadding={12}
                onOpenAutoFocus={(event) => event.preventDefault()}
                className="w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-2xl border-foreground/15 p-0"
              >
                <AllActiveAuthorsCard
                  label={label}
                  authors={authors}
                  selectedAuthorKey={selectedAuthorKey}
                  onSelect={(key) => {
                    onSelect(key);
                    setCardOpen(false);
                    revealAvatarInStrip(key);
                  }}
                />
              </PopoverContent>
            </Popover>
          </div>
        ) : null}
      </div>
    </TooltipProvider>
  );
}

function AllActiveAuthorsCard({
  label,
  authors,
  selectedAuthorKey,
  onSelect,
}: {
  label: string;
  authors: ActiveFollowingAuthor[];
  selectedAuthorKey: string;
  onSelect: (key: string) => void;
}) {
  const [filterQuery, setFilterQuery] = useState("");
  const filteredList = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return authors;
    return authors.filter(
      (item) =>
        item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q),
    );
  }, [authors, filterQuery]);
  const isFiltered = filterQuery.trim().length > 0;

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between px-3 pb-1.5 pt-2.5">
        <p className="text-[12px] font-medium tracking-[0.01em] text-foreground">
          {label}活跃作者
        </p>
        <p className="tnum text-[11px] text-muted-foreground">
          {isFiltered ? `${filteredList.length}/${authors.length}` : authors.length}
        </p>
      </div>

      <div className="flex flex-col gap-1.5 px-2.5 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="text"
            value={filterQuery}
            onChange={(event) => setFilterQuery(event.target.value)}
            placeholder="搜索作者昵称或 ID"
            aria-label={`搜索${label}活跃作者`}
            spellCheck={false}
            autoComplete="off"
            className="h-7 rounded-lg border-border/70 bg-muted/40 pl-7 pr-6 text-[11px] focus-visible:bg-background"
          />
          {filterQuery ? (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setFilterQuery("")}
              className="absolute right-1.5 top-1/2 grid size-4 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
            >
              <X className="size-2.5" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="px-1.5 pb-2">
        {filteredList.length ? (
          <div
            className="reader-scrollbar grid grid-cols-4 snap-y snap-proximity overflow-y-auto overscroll-contain"
            style={{
              maxHeight: authorGridMaxHeight(filteredList.length),
              gridAutoRows: AUTHOR_GRID_ROW_HEIGHT,
              gap: AUTHOR_GRID_GAP,
            }}
            role="group"
            aria-label={`${label}活跃作者`}
          >
            {filteredList.map((author) => {
              const active = selectedAuthorKey === author.key;
              return (
                <div
                  key={author.key}
                  className="group/card relative h-full min-w-0 snap-start rounded-[10px]"
                >
                  <button
                    type="button"
                    aria-label={`${author.name} · 近期 ${author.postCount} 条动态`}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "flex size-full min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-[10px] px-1 py-1.5 text-muted-foreground transition-colors",
                      "hover:bg-accent hover:text-accent-foreground",
                      "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      active && "text-foreground",
                    )}
                    onClick={() => onSelect(author.key)}
                  >
                    <span
                      className="rail-avatar relative size-9 shrink-0 rounded-full transition-transform duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/card:scale-110 motion-reduce:transition-none motion-reduce:group-hover/card:scale-100"
                      data-active={active ? "true" : "false"}
                    >
                      <Avatar
                        name={author.name}
                        avatar={author.avatar}
                        platform={author.platform}
                        className="size-full"
                      />
                    </span>
                    <span
                      className="block w-full shrink-0 truncate text-center text-[10.5px] font-medium leading-[15px] text-foreground/90"
                      title={author.name}
                    >
                      {author.name}
                    </span>
                    <span className="tnum block shrink-0 text-[9.5px] leading-[13px] tracking-[0.04em] text-muted-foreground/70">
                      {author.postCount} 条
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="py-6 text-center text-[11px] text-muted-foreground">没有匹配的作者</p>
        )}
      </div>
    </div>
  );
}
