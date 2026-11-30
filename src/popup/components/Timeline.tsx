import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowUp,
  CornerUpLeft,
  ExternalLink,
  Heart,
  List,
  MessageCircle,
  RefreshCw,
  Repeat2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { FEED_ALL, type FeedPerson } from "@/lib/config";
import {
  dayKey,
  dayLabel,
  formatClock,
  formatRelativeShort,
  platformShort,
  shortCount,
} from "@/lib/format";
import { classifyPostCard } from "@/lib/post-card";
import { countFreshPosts } from "@/lib/source-update";
import { storageGet, storageSet } from "@/lib/chrome-api";
import {
  NEAR_TOP_PX,
  TRUE_TOP_PX,
  captureAnchorFromRects,
  fallbackAnchorKey,
  jumpToLatestScrollTop,
  pinnedAnchorAfterLayout,
  readingContextKey,
  shouldAckProgrammaticJump,
  shouldShowFreshCue,
  upsertReadingPosition,
  loadReadingPositions,
  saveReadingPosition,
  type ReadingPosition,
  type ReadingSurface,
} from "@/lib/reading-position";
import { looksDeletedPlaceholder, type ChainEntry } from "@/lib/rich-text";
import type { Post } from "@/lib/sanitize";
import type { DisplayDensity, HomeHiddenMedia } from "@/hooks/useReader";
import { cn } from "@/lib/utils";
import { preload as preloadTranslator } from "@/lib/x-translate";
import { Avatar } from "./Avatar";
import { MediaGrid } from "./MediaGrid";
import { Clamp } from "./Clamp";
import { RichText, TranslatableText } from "./TranslatableText";

function TimelineEmpty({ title, description }: { title: string; description: string }) {
  return (
    <Empty className="gap-2 border-0 px-8 py-20 md:p-8">
      <EmptyHeader className="gap-2">
        <EmptyMedia
          variant="icon"
          className="mb-0 size-9 rounded-[10px] border border-border/70 bg-muted/60"
        >
          <List />
        </EmptyMedia>
        <EmptyTitle className="mt-1 text-[12px] font-semibold tracking-[-0.005em]">
          {title}
        </EmptyTitle>
        <EmptyDescription className="max-w-[240px] text-[11px] leading-[1.6]">
          {description}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** 统一引用与转发链容器：同一卡片内用 1px 细线分层，避免双灰框堆叠与圆角左竖线变形 */
function QuotedContextCard({
  chain,
  embed,
  platform,
  query,
  translateEnabled,
  mediaKeyForUrl,
  hiddenMediaKeys,
  onHideMedia,
}: {
  chain: ChainEntry[];
  embed: {
    authorName: string;
    text: string;
    unavailable: boolean;
    mediaUrls: string[];
  } | null;
  platform: string;
  query: string;
  translateEnabled: boolean;
  mediaKeyForUrl?: (url: string) => string;
  hiddenMediaKeys?: Set<string>;
  onHideMedia?: (key: string, url: string) => void;
}) {
  const hasChain = chain.length > 0;
  const hasEmbed = Boolean(embed);
  if (!hasChain && !hasEmbed) return null;
  const deleted =
    embed && !embed.unavailable && !embed.mediaUrls.length && looksDeletedPlaceholder(embed.text);

  return (
    <div className="mt-2.5 overflow-hidden rounded-xl border border-border/60 bg-foreground/[0.022]">
      {hasChain ? (
        <div className="px-3 py-2.5">
          <Clamp
            lines={4}
            resetKey={chain.map((c) => c.name + c.text).join("|")}
            density="compact"
            className="text-pretty-body break-words whitespace-pre-wrap select-text !text-foreground/78"
          >
            {chain.map((entry, i) => (
              <span key={i} className={cn("block", i > 0 && "mt-1.5")}>
                <span className="font-semibold text-foreground/90">{entry.name}</span>
                {entry.replyTo ? (
                  <span className="text-muted-foreground/75"> 回复 {entry.replyTo}</span>
                ) : null}
                <span className="text-foreground/75">：</span>
                <RichText text={entry.text} query={query} />
              </span>
            ))}
          </Clamp>
        </div>
      ) : null}
      {embed ? (
        <div className={cn("px-3 py-2.5", hasChain && "border-t border-border/50 bg-foreground/[0.015]")}>
          {embed.unavailable || deleted ? (
            <p className="text-[11px] tracking-[0.015em] text-muted-foreground/75">
              {deleted ? embed.text : "原帖内容暂不可用"}
            </p>
          ) : (
            <>
              {embed.authorName ? (
                <div className="mb-0.5 text-[11.5px] font-semibold tracking-[-0.005em] text-foreground/88">
                  {embed.authorName}
                </div>
              ) : null}
              {embed.text ? (
                <TranslatableText
                  text={embed.text}
                  query={query}
                  density="compact"
                  enabled={translateEnabled}
                  clampLines={3}
                  className="!text-foreground/75"
                />
              ) : null}
            </>
          )}
          <MediaGrid
            urls={embed.mediaUrls}
            compact
            platform={platform}
            mediaKeyForUrl={mediaKeyForUrl}
            hiddenMediaKeys={hiddenMediaKeys}
            onHideMedia={onHideMedia}
          />
        </div>
      ) : null}
    </div>
  );
}

/** 互动数据：有值才出现，零值不占位，避免每行右侧出现一排 0 */
function Metrics({
  post,
  density,
  className,
}: {
  post: Post;
  density: DisplayDensity;
  className?: string;
}) {
  const items: Array<{ key: string; icon: ReactNode; value: number }> = [
    { key: "reply", icon: <MessageCircle className="size-[12.5px]" strokeWidth={1.75} />, value: post.replyCount },
    { key: "repost", icon: <Repeat2 className="size-[13px]" strokeWidth={1.75} />, value: post.retweetCount },
    { key: "like", icon: <Heart className="size-[12.5px]" strokeWidth={1.75} />, value: post.likeCount },
  ].filter((item) => item.value > 0);

  if (!items.length) return null;
  return (
    <div
      className={cn(
        "tnum flex items-center gap-4 font-normal tracking-[0.01em] text-muted-foreground/65 transition-colors duration-150 group-hover:text-muted-foreground/90 text-[length:var(--meta-size,11px)]",
        density === "compact" ? "mt-2" : density === "spacious" ? "mt-3" : "mt-2.5",
        className,
      )}
    >
      {items.map((item) => (
        <span key={item.key} className="inline-flex items-center gap-1">
          <span className="opacity-80">{item.icon}</span>
          {shortCount(item.value)}
        </span>
      ))}
    </div>
  );
}

function PlatformBadge({ platform, label }: { platform: string; label: string }) {
  const dotClass =
    platform === "weibo"
      ? "bg-[#e74b3c]"
      : platform === "xueqiu"
        ? "bg-[#3977c3]"
        : "bg-foreground/80";
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-foreground/[0.045] px-1.5 py-[1px] font-medium tracking-[0.015em] text-muted-foreground/85 text-[length:var(--badge-size,10px)]"
      title={`来源：${label}`}
    >
      <span className={cn("size-[5px] rounded-full", dotClass)} aria-hidden="true" />
      {label}
    </span>
  );
}

const PostRow = memo(function PostRow({
  post,
  person,
  platform,
  displayName,
  query,
  density,
  showAvatar,
  translateEnabled,
  onOpen,
  anchorKey,
  kbdFocused,
  hiddenMediaKeys,
  onHideMedia,
  columnPlatform,
}: {
  post: Post;
  person?: FeedPerson;
  platform: string;
  displayName: string;
  query: string;
  density: DisplayDensity;
  showAvatar: boolean;
  translateEnabled: boolean;
  onOpen: (post: Post) => void;
  anchorKey: string;
  kbdFocused?: boolean;
  hiddenMediaKeys?: Set<string>;
  onHideMedia?: (media: HomeHiddenMedia) => void;
  surface?: ReadingSurface;
  columnPlatform?: string;
  persistPositions?: boolean;
}) {
  const card = classifyPostCard(post);
  const platformLabel = platformShort(platform);
  const mediaFeedKey = post.feedKey || person?.key || "";
  const mediaKeyFor = (context: HomeHiddenMedia["context"]) => (url: string) =>
    `${mediaFeedKey}:${post.id}:${context}:${url}`;
  const hideMedia =
    (context: HomeHiddenMedia["context"], author: string) => (key: string, url: string) => {
      if (!mediaFeedKey || !onHideMedia) return;
      onHideMedia({
        key,
        url,
        feedKey: mediaFeedKey,
        postId: post.id,
        authorName: author || displayName,
        platform,
        context,
        postText: (card.body || post.summary || post.title || "").slice(0, 180),
      });
    };
  const hasMetrics = post.replyCount + post.retweetCount + post.likeCount > 0;
  const timeTitle = new Date(post.timestamp).toLocaleString("zh-CN", {
    dateStyle: "full",
    timeStyle: "short",
  });

  const timeNode = (
    <time
      className="tnum shrink-0 font-normal tracking-[0.02em] text-muted-foreground/80 text-[length:var(--meta-size,11px)]"
      dateTime={new Date(post.timestamp).toISOString()}
      title={timeTitle}
    >
      {formatRelativeShort(post.timestamp) || formatClock(post.timestamp)}
    </time>
  );

  const timeElement = post.url ? (
    <a
      href={post.url}
      target="_blank"
      rel="noopener noreferrer"
      className="mr-0.5 inline-flex shrink-0 items-center hover:underline hover:underline-offset-2"
      onClick={(event) => {
        event.stopPropagation();
        if (typeof chrome !== "undefined" && typeof chrome.tabs?.create === "function") {
          event.preventDefault();
          onOpen(post);
        }
      }}
    >
      {timeNode}
    </a>
  ) : (
    <span className="mr-0.5 inline-flex shrink-0 items-center">{timeNode}</span>
  );

  const actionButtons = (
    <span className="flex items-center opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100">
      <Button
        variant="ghost"
        size="icon"
        className="size-[21px] rounded-[6px] text-muted-foreground/75 hover:bg-accent hover:text-accent-foreground"
        aria-label={`在${platformLabel}打开原帖`}
        title="在新标签打开原帖"
        data-open-post="1"
        asChild
      >
        <a
          href={post.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => {
            event.stopPropagation();
            if (typeof chrome !== "undefined" && typeof chrome.tabs?.create === "function") {
              event.preventDefault();
              onOpen(post);
            }
          }}
        >
          <ExternalLink className="size-[12.5px]" />
        </a>
      </Button>
    </span>
  );

  const bodyBlock = (
    <>
      <TranslatableText
        text={card.body}
        query={query}
        density={density}
        enabled={translateEnabled}
        clampLines={8}
      />
      <MediaGrid
        urls={card.mediaUrls}
        platform={platform}
        mediaKeyForUrl={onHideMedia ? mediaKeyFor("post") : undefined}
        hiddenMediaKeys={hiddenMediaKeys}
        onHideMedia={onHideMedia ? hideMedia("post", displayName) : undefined}
      />
      {card.chain.length || card.embed ? (
        <QuotedContextCard
          chain={card.chain}
          embed={card.embed}
          platform={platform}
          query={query}
          translateEnabled={translateEnabled}
          mediaKeyForUrl={onHideMedia ? mediaKeyFor("quote") : undefined}
          hiddenMediaKeys={hiddenMediaKeys}
          onHideMedia={
            onHideMedia && card.embed ? hideMedia("quote", card.embed.authorName) : undefined
          }
        />
      ) : null}
      {showAvatar && hasMetrics ? <Metrics post={post} density={density} /> : null}
    </>
  );

  return (
    <article
      className={cn(
        "content-auto row-hairline group relative px-4 transition-colors duration-150 hover:bg-foreground/[0.018]",
        density === "compact" ? "py-3" : density === "spacious" ? "py-5" : "py-[15px]",
        kbdFocused && "bg-primary/[0.045] ring-1 ring-inset ring-primary/25",
      )}
      data-id={post.id}
      data-feed={post.feedKey}
      data-platform={platform}
      data-card-kind={card.kind}
      data-post-key={anchorKey}
      data-anchor={anchorKey}
      data-kbd-focused={kbdFocused ? "true" : undefined}
    >
      {showAvatar ? (
        <div className="flex gap-3">
          <span className="mt-[2px] size-[34px] shrink-0" aria-hidden="true">
            <Avatar name={displayName} avatar={post.authorAvatar || person?.avatar} platform={platform} />
          </span>
          <div className="min-w-0 flex-1">
            {card.hint ? (
              <div className="mb-1 flex items-center gap-1 text-[10.5px] tracking-[0.01em] text-muted-foreground/75">
                <Repeat2 className="size-[10.5px] shrink-0" />
                <span className="truncate">{card.hint}</span>
              </div>
            ) : null}
            <div className="flex items-baseline gap-1.5">
              <span className="truncate font-semibold tracking-[-0.01em] text-foreground text-[length:var(--author-size,13.5px)]">
                {displayName}
              </span>
              {!columnPlatform ? <PlatformBadge platform={platform} label={platformLabel} /> : null}
              <span className="ml-auto flex shrink-0 items-center gap-0.5 pl-2">
                {timeElement}
                {actionButtons}
              </span>
            </div>
            {card.replyLabel ? (
              <div className="mt-0.5 flex items-center gap-1 text-[11px] font-normal tracking-[0.005em] text-muted-foreground/70">
                <CornerUpLeft className="size-[10.5px] shrink-0 opacity-70" />
                <span className="truncate">{card.replyLabel}</span>
              </div>
            ) : null}
            {bodyBlock}
          </div>
        </div>
      ) : (
        // 单源流：时间左对齐作为视觉锚点，转发/回复紧随其后，消除左侧大片空白。
        <div className="min-w-0">
          <span className="sr-only">{displayName}</span>
          <div className="mb-1 flex min-w-0 items-center gap-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {timeElement}
              {card.hint ? (
                <span className="inline-flex min-w-0 items-center gap-1 text-[11px] tracking-[0.01em] text-muted-foreground/75">
                  <span className="text-muted-foreground/45" aria-hidden="true">·</span>
                  <Repeat2 className="size-[11px] shrink-0 opacity-75" />
                  <span className="truncate">{card.hint}</span>
                </span>
              ) : null}
              {card.replyLabel ? (
                <span className="inline-flex min-w-0 items-center gap-1 text-[11px] font-normal text-muted-foreground/70">
                  <span className="text-muted-foreground/45" aria-hidden="true">·</span>
                  <CornerUpLeft className="size-[10.5px] shrink-0 opacity-70" />
                  <span className="truncate">{card.replyLabel}</span>
                </span>
              ) : null}
            </div>
            <span className="ml-auto flex shrink-0 items-center pl-2">{actionButtons}</span>
          </div>
          {bodyBlock}
          {hasMetrics ? <Metrics post={post} density={density} /> : null}
        </div>
      )}
    </article>
  );
});

type DayGroup = { key: string; label: string; posts: Post[] };

function groupByDay(posts: Post[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const post of posts) {
    const key = dayKey(post.timestamp);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.posts.push(post);
    else groups.push({ key, label: dayLabel(post.timestamp), posts: [post] });
  }
  return groups;
}

function postAnchorKey(post: Post, fallbackFeed: string) {
  return (post.feedKey || fallbackFeed) + ":" + post.id;
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function cssAttr(value: string) {
  return typeof CSS !== "undefined" && CSS.escape ? CSS.escape(value) : value.replace(/"/g, '\\"');
}

type FeedSlideDir = "from-left" | "from-right" | null;

function useFeedSlide(feedKey: string, feedOrder: string[]) {
  const prevKeyRef = useRef(feedKey);
  const [slide, setSlide] = useState<{ key: number; dir: FeedSlideDir }>({
    key: 0,
    dir: null,
  });

  useEffect(() => {
    const prev = prevKeyRef.current;
    if (prev === feedKey) return;
    const prevIdx = feedOrder.indexOf(prev);
    const nextIdx = feedOrder.indexOf(feedKey);
    const dir: FeedSlideDir =
      prevIdx < 0 || nextIdx < 0 ? "from-right" : nextIdx > prevIdx ? "from-right" : "from-left";
    prevKeyRef.current = feedKey;
    setSlide((s) => ({ key: s.key + 1, dir }));
  }, [feedKey, feedOrder]);

  return slide;
}

export function Timeline({
  posts,
  feedList,
  timelines,
  activeFeedKey,
  isAllFeed,
  query,
  density,
  translateEnabled = true,
  loadingMore,
  refreshing,
  loadMoreDone,
  timelineError,
  onOpen,
  onScrollNearEnd,
  scrollToTopToken = 0,
  timelineFresh,
  onAcknowledgeLatest,
  emptyCopy,
  hiddenMediaKeys,
  onHideMedia,
  surface = "reader",
  columnPlatform,
  persistPositions = true,
  scrollSyncKey,
  showSingleSourceAvatars = false,
}: {
  posts: Post[];
  feedList: FeedPerson[];
  timelines: Record<string, unknown[]>;
  activeFeedKey: string;
  isAllFeed: boolean;
  query: string;
  density: DisplayDensity;
  translateEnabled?: boolean;
  loadingMore: boolean;
  refreshing: boolean;
  loadMoreDone: boolean;
  timelineError: Record<
    string,
    { error?: string; at?: number; retryAfterMs?: number; platformPause?: boolean }
  >;
  onOpen: (post: Post) => void;
  onScrollNearEnd: () => void;
  scrollToTopToken?: number;
  timelineFresh: Record<string, string[]>;
  onAcknowledgeLatest: (keys: string[]) => void;
  emptyCopy?: {
    notReadyDescription?: string;
    noSourceDescription?: string;
    noPostsDescription?: string;
    loadingLabel?: string;
  };
  hiddenMediaKeys?: Set<string>;
  onHideMedia?: (media: HomeHiddenMedia) => void;
  surface?: ReadingSurface;
  columnPlatform?: string;
  persistPositions?: boolean;
  scrollSyncKey?: string;
  showSingleSourceAvatars?: boolean;
}) {
  const personMap = useMemo(() => new Map(feedList.map((p) => [p.key, p])), [feedList]);
  const groups = useMemo(() => groupByDay(posts), [posts]);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [scrollerEl, setScrollerEl] = useState<HTMLDivElement | null>(null);
  const feedKey = isAllFeed ? FEED_ALL : activeFeedKey;
  const feedOrder = useMemo(() => [FEED_ALL, ...feedList.map((person) => person.key)], [feedList]);
  const slide = useFeedSlide(feedKey, feedOrder);

  const seenRef = useRef<Set<string>>(new Set());
  const anchorRef = useRef<{ key: string; offset: number } | null>(null);
  const postOrderRef = useRef<string[]>([]);
  const contextKey = readingContextKey({
    surface,
    feedKey,
    isAllFeed,
    platform: columnPlatform,
  });
  const contextKeyRef = useRef(contextKey);
  const pinTopRef = useRef(false);
  const flyingToTopRef = useRef(false);
  const applyingAnchorRef = useRef(false);
  const holdingPinRef = useRef(false);
  const suppressJumpAckRef = useRef(false);
  const suppressJumpAckTimerRef = useRef<number>(0);
  const jumpGenRef = useRef(0);
  const jumpCleanupRef = useRef<(() => void) | null>(null);
  const lastScrollRef = useRef(0);
  const scrollTopRef = useRef(0);
  const freshCountRef = useRef(0);
  const [showFreshCue, setShowFreshCue] = useState(false);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const restoringRef = useRef(false);
  const positionsRef = useRef<Record<string, ReadingPosition>>({});
  const positionsLoadedRef = useRef(false);
  const persistTimerRef = useRef<number | null>(null);
  const autoFillKeyRef = useRef<string>("");
  const onScrollNearEndRef = useRef(onScrollNearEnd);
  onScrollNearEndRef.current = onScrollNearEnd;
  const anchorOf = useCallback((post: Post) => postAnchorKey(post, activeFeedKey), [activeFeedKey]);
  const contextPosts = useMemo(() => posts.map(anchorOf), [posts, anchorOf]);

  const bindScroller = useCallback((node: HTMLDivElement | null) => {
    scrollerRef.current = node;
    setScrollerEl((prev) => (prev === node ? prev : node));
  }, []);

  const captureAnchor = useCallback((opts?: { assign?: boolean }) => {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.clientHeight === 0) return null;
    const edge = scroller.getBoundingClientRect().top;
    const nodes = [...scroller.querySelectorAll<HTMLElement>("[data-anchor]")];
    const snap = captureAnchorFromRects(
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return { key: node.dataset.anchor || "", top: rect.top, bottom: rect.bottom };
      }),
      edge,
    );
    // assign 默认为 true，供用户滚动时更新锚点。前置插入后的 peek 必须传 assign:false，
    // 否则会把已钉住的原帖覆盖成视口边缘的新帖，随后 ResizeObserver 按错帖补偿。
    if (snap && opts?.assign !== false) anchorRef.current = snap;
    return snap;
  }, []);

  const applyAnchor = useCallback((key: string, offset: number) => {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.clientHeight === 0 || !key) return false;
    const el = scroller.querySelector<HTMLElement>(`[data-anchor="${cssAttr(key)}"]`);
    if (!el) return false;
    applyingAnchorRef.current = true;
    try {
      const delta =
        el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - offset;
      if (Math.abs(delta) > 1) {
        scroller.dataset.anchorAdjusting = "1";
        scroller.scrollTop += delta;
        requestAnimationFrame(() => {
          delete scroller.dataset.anchorAdjusting;
        });
      }
      lastScrollRef.current = scroller.scrollTop;
      scrollTopRef.current = scroller.scrollTop;
      const nextCue = shouldShowFreshCue(freshCountRef.current, scroller.scrollTop);
      setShowFreshCue((prev) => (prev === nextCue ? prev : nextCue));
      anchorRef.current = { key, offset };
      return true;
    } finally {
      applyingAnchorRef.current = false;
    }
  }, []);

  const persistAnchor = useCallback(
    (snap?: { key: string; offset: number } | null) => {
      const current = snap || anchorRef.current;
      if (!current?.key) return;
      const position: ReadingPosition = {
        contextKey,
        anchorKey: current.key,
        offset: current.offset,
        savedAt: Date.now(),
      };
      positionsRef.current = upsertReadingPosition(positionsRef.current, position);
      if (!persistPositions) return;
      if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        void (async () => {
          const merged = await saveReadingPosition(
            { get: storageGet, set: storageSet },
            position,
          );
          positionsRef.current = merged;
        })();
      }, 200);
    },
    [contextKey, persistPositions],
  );

  const restoreContextPosition = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const saved = positionsRef.current[contextKey];
    const keys = posts.map(anchorOf);
    if (saved?.anchorKey) {
      const key = keys.includes(saved.anchorKey)
        ? saved.anchorKey
        : fallbackAnchorKey(saved.anchorKey, postOrderRef.current, keys);
      if (key && applyAnchor(key, key === saved.anchorKey ? saved.offset : 0)) {
        postOrderRef.current = keys;
        return;
      }
    }
    const current = captureAnchor();
    persistAnchor(current);
    postOrderRef.current = keys;
  }, [anchorOf, applyAnchor, captureAnchor, contextKey, persistAnchor, posts]);

  const freshCount = useMemo(
    () => countFreshPosts(posts, timelineFresh, isAllFeed ? "" : activeFeedKey),
    [posts, timelineFresh, isAllFeed, activeFeedKey],
  );
  freshCountRef.current = freshCount;

  useEffect(() => {
    const nextCue = shouldShowFreshCue(freshCount, scrollTopRef.current);
    setShowFreshCue((prev) => (prev === nextCue ? prev : nextCue));
  }, [freshCount]);

  useEffect(() => {
    setFocusedKey(null);
  }, [contextKey]);

  useEffect(() => {
    if (surface !== "reader" || !contextPosts.length) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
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
      const key = event.key.toLowerCase();
      if (key === "j" || key === "k") {
        event.preventDefault();
        setFocusedKey((prev) => {
          const idx = prev ? contextPosts.indexOf(prev) : -1;
          const nextIdx =
            key === "j"
              ? idx < 0
                ? 0
                : Math.min(contextPosts.length - 1, idx + 1)
              : idx < 0
                ? 0
                : Math.max(0, idx - 1);
          const nextKey = contextPosts[nextIdx] ?? null;
          if (nextKey && scrollerRef.current) {
            const el = scrollerRef.current.querySelector<HTMLElement>(
              `[data-anchor="${cssAttr(nextKey)}"]`,
            );
            // 键盘导航不加平滑滚动动画，直接瞬切定位
            el?.scrollIntoView({ block: "nearest", behavior: "auto" });
          }
          return nextKey;
        });
      } else if (key === "o" && focusedKey) {
        const idx = contextPosts.indexOf(focusedKey);
        const post = idx >= 0 ? posts[idx] : undefined;
        if (post?.url) {
          event.preventDefault();
          onOpen(post);
        }
      } else if (event.key === "Escape" && focusedKey) {
        setFocusedKey(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [surface, contextPosts, focusedKey, posts, onOpen]);

  const jumpToLatest = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    jumpCleanupRef.current?.();
    const gen = ++jumpGenRef.current;
    const behavior = prefersReducedMotion() ? "auto" : "smooth";
    flyingToTopRef.current = true;
    pinTopRef.current = true;
    holdingPinRef.current = false;

    const collectFreshKeys = () => {
      const fallback = isAllFeed ? "" : activeFeedKey;
      const keys = new Set<string>();
      for (const post of posts) {
        const key = String(post.feedKey || fallback || "");
        const id = String(post.id || "");
        const fresh = timelineFresh[key];
        if (key && id && Array.isArray(fresh) && fresh.includes(id)) keys.add(key);
      }
      return [...keys];
    };

    const cleanup = () => {
      scroller.removeEventListener("wheel", onInterrupt);
      scroller.removeEventListener("touchstart", onInterrupt);
      scroller.removeEventListener("pointerdown", onInterrupt);
      scroller.removeEventListener("scrollend", onArrived);
      window.clearTimeout(safety);
      if (jumpCleanupRef.current === cleanup) jumpCleanupRef.current = null;
    };

    const onInterrupt = () => {
      if (jumpGenRef.current !== gen || !flyingToTopRef.current) return;
      flyingToTopRef.current = false;
      pinTopRef.current = false;
      // 同值 scrollTo 常常是 no-op，无法取消正在进行的 smooth；先微调再写回当前值才能停住动画。
      const top = scroller.scrollTop;
      scroller.scrollTo({ top: top + 1, behavior: "auto" });
      scroller.scrollTop = top;
      suppressJumpAckRef.current = true;
      if (suppressJumpAckTimerRef.current) window.clearTimeout(suppressJumpAckTimerRef.current);
      suppressJumpAckTimerRef.current = window.setTimeout(() => {
        suppressJumpAckRef.current = false;
        suppressJumpAckTimerRef.current = 0;
      }, 400);
      cleanup();
    };

    const onArrived = () => {
      if (
        !shouldAckProgrammaticJump({
          scrollTop: scroller.scrollTop,
          interrupted: false,
          flying: jumpGenRef.current === gen && flyingToTopRef.current,
        })
      ) {
        return;
      }
      flyingToTopRef.current = false;
      pinTopRef.current = false;
      cleanup();
      const keys = collectFreshKeys();
      if (keys.length) onAcknowledgeLatest(keys);
      seenRef.current = new Set(posts.map(anchorOf));
      persistAnchor(captureAnchor());
    };

    const safety = window.setTimeout(() => {
      if (jumpGenRef.current !== gen) return;
      if (scroller.scrollTop <= TRUE_TOP_PX) onArrived();
      else {
        flyingToTopRef.current = false;
        pinTopRef.current = false;
        cleanup();
      }
    }, 2000);

    jumpCleanupRef.current = cleanup;
    scroller.addEventListener("wheel", onInterrupt, { passive: true });
    scroller.addEventListener("touchstart", onInterrupt, { passive: true });
    scroller.addEventListener("pointerdown", onInterrupt, { passive: true });
    scroller.addEventListener("scrollend", onArrived);
    scroller.scrollTo({ top: jumpToLatestScrollTop(), behavior });
    if (behavior === "auto" || scroller.scrollTop <= TRUE_TOP_PX) {
      requestAnimationFrame(() => requestAnimationFrame(onArrived));
    }
  }, [posts, anchorOf, isAllFeed, activeFeedKey, timelineFresh, onAcknowledgeLatest, captureAnchor, persistAnchor]);

  useEffect(() => {
    if (!persistPositions) {
      positionsLoadedRef.current = true;
      return;
    }
    let cancelled = false;
    void (async () => {
      const loaded = await loadReadingPositions({ get: storageGet, set: storageSet });
      if (cancelled) return;
      positionsRef.current = loaded;
      positionsLoadedRef.current = true;
      restoringRef.current = true;
      restoreContextPosition();
      restoringRef.current = false;
    })();
    return () => {
      cancelled = true;
    };
    // 仅在初次挂载时读盘；之后靠内存缓存与防抖写入。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persistPositions]);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const contextChanged = contextKeyRef.current !== contextKey;
    if (contextChanged) {
      contextKeyRef.current = contextKey;
      seenRef.current = new Set(posts.map(anchorOf));
      restoringRef.current = true;
      restoreContextPosition();
      restoringRef.current = false;
      return;
    }
    if (seenRef.current.size === 0) {
      seenRef.current = new Set(posts.map(anchorOf));
      restoringRef.current = true;
      restoreContextPosition();
      restoringRef.current = false;
      return;
    }
    if (flyingToTopRef.current) {
      postOrderRef.current = posts.map(anchorOf);
      return;
    }
    const ids = posts.map(anchorOf);
    const prevSet = seenRef.current;
    const added = ids.filter((id) => !prevSet.has(id));
    const removed = [...prevSet].filter((id) => !ids.includes(id));
    seenRef.current = new Set(ids);
    const prepended = added.filter((id) => {
      const index = ids.indexOf(id);
      return index >= 0 && index <= 2;
    });
    if (!prepended.length && !removed.length) {
      postOrderRef.current = ids;
      return;
    }
    const prevAnchor = anchorRef.current;
    if (prevAnchor?.key) {
      const key = ids.includes(prevAnchor.key)
        ? prevAnchor.key
        : fallbackAnchorKey(prevAnchor.key, postOrderRef.current, ids);
      if (key) applyAnchor(key, key === prevAnchor.key ? prevAnchor.offset : 0);
      // 钉住刚 apply 的 key+offset，不要按边缘重采。布局尚未完成时先钉住，留给 ResizeObserver 按同一锚点再补偿。
      const kept = pinnedAnchorAfterLayout(anchorRef.current, captureAnchor({ assign: false }));
      if (kept) {
        anchorRef.current = kept;
        persistAnchor(kept);
      }
      holdingPinRef.current = true;
    } else {
      persistAnchor(captureAnchor());
    }
    postOrderRef.current = ids;
  }, [
    posts,
    contextKey,
    anchorOf,
    applyAnchor,
    captureAnchor,
    persistAnchor,
    restoreContextPosition,
  ]);

  const maybeAutoFillViewport = useCallback(
    (scroller: HTMLDivElement | null) => {
      if (
        !scroller ||
        scroller.clientHeight === 0 ||
        loadingMore ||
        loadMoreDone ||
        refreshing ||
        posts.length === 0
      ) {
        return;
      }
      if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight >= 240) return;
      const fillKey = `${contextKey}:${posts.length}`;
      if (autoFillKeyRef.current === fillKey) return;
      autoFillKeyRef.current = fillKey;
      onScrollNearEndRef.current();
    },
    [contextKey, loadMoreDone, loadingMore, posts.length, refreshing],
  );

  useEffect(() => {
    autoFillKeyRef.current = "";
  }, [contextKey]);

  useEffect(() => {
    if (!scrollerEl) return;
    const frame = requestAnimationFrame(() => maybeAutoFillViewport(scrollerEl));
    return () => cancelAnimationFrame(frame);
  }, [scrollerEl, maybeAutoFillViewport]);

  useEffect(() => {
    const scroller = scrollerEl;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      maybeAutoFillViewport(scroller);
      const anchor = anchorRef.current;
      // 前置钉住期间必须继续按原帖补偿延迟布局；回顶飞行或同步滚动跟随期间跳过，避免把跟随列拉回旧锚点。
      if (
        !anchor?.key ||
        flyingToTopRef.current ||
        scroller.dataset.syncScrolling === "1" ||
        (pinTopRef.current && !holdingPinRef.current)
      ) {
        return;
      }
      applyAnchor(anchor.key, anchor.offset);
    });
    observer.observe(scroller);
    const first = scroller.firstElementChild;
    if (first instanceof HTMLElement) observer.observe(first);
    return () => observer.disconnect();
  }, [applyAnchor, maybeAutoFillViewport, scrollerEl, contextPosts]);

  useEffect(() => {
    if (!scrollerEl || !scrollToTopToken) return;
    pinTopRef.current = true;
    scrollerEl.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [scrollToTopToken, scrollerEl]);

  useEffect(() => {
    return () => {
      if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
      jumpCleanupRef.current?.();
      flyingToTopRef.current = false;
      if (suppressJumpAckTimerRef.current) window.clearTimeout(suppressJumpAckTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!translateEnabled) return;
    void preloadTranslator();
  }, [translateEnabled]);

  let body: ReactNode;

  if (!isAllFeed && !activeFeedKey) {
    body = (
      <TimelineEmpty
        title="信息源尚未就绪"
        description={emptyCopy?.notReadyDescription || "正在读取订阅对象，或点订阅栏的添加按钮。"}
      />
    );
  } else if (!posts.length) {
    const failedFeed = !isAllFeed
      ? timelineError[activeFeedKey]
        ? { key: activeFeedKey, failure: timelineError[activeFeedKey] }
        : null
      : !refreshing && feedList.length > 0 && feedList.some((p) => Boolean(timelineError[p.key]))
        ? (() => {
            const hit = feedList.find((p) => Boolean(timelineError[p.key]));
            return hit ? { key: hit.key, failure: timelineError[hit.key] } : null;
          })()
        : null;
    if (failedFeed?.failure) {
      const failedPlatform =
        columnPlatform ||
        personMap.get(failedFeed.key)?.platform ||
        String(failedFeed.key).split(":")[0] ||
        "平台";
      const rawError = failedFeed.failure.error || "未知错误";
      const retryAfterMs = Number(failedFeed.failure.retryAfterMs) || 0;
      const failedAt = Number(failedFeed.failure.at) || 0;
      const remainingMs = failedAt && retryAfterMs > 0 ? failedAt + retryAfterMs - Date.now() : 0;
      const waitHint =
        remainingMs > 15_000
          ? `约 ${Math.max(1, Math.ceil(remainingMs / 60_000))} 分钟后再点刷新重试。`
          : "点刷新按钮重试。";
      body = (
        <TimelineEmpty
          title="读取动态失败"
          description={platformShort(failedPlatform) + "返回：" + rawError + "。" + waitHint}
        />
      );
    } else if (query) {
      body = <TimelineEmpty title="暂时没有帖子" description="没有符合搜索条件的内容。" />;
    } else if (!feedList.length) {
      body = (
        <TimelineEmpty
          title="还没有信息源"
          description={
            emptyCopy?.noSourceDescription || "点订阅栏「＋」订阅雪球、微博或 X 账号。"
          }
        />
      );
    } else {
      const loaded = isAllFeed
        ? feedList.some((p) => Array.isArray(timelines[p.key]))
        : Array.isArray(timelines[activeFeedKey]);
      if (loaded && !refreshing) {
        body = (
          <TimelineEmpty
            title="暂时没有帖子"
            description={emptyCopy?.noPostsDescription || "该对象目前没有符合条件的内容。"}
          />
        );
      } else {
        body = (
          <div className="flex flex-col gap-3 px-4 py-4" aria-busy="true" aria-live="polite">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex gap-3">
                <Skeleton className="size-9 shrink-0 rounded-full" />
                <div className="flex flex-1 flex-col gap-2 pt-1">
                  <Skeleton className="h-3 w-24" />
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-3/4" />
                </div>
              </div>
            ))}
            <p className="pt-1 text-center text-[11px] text-muted-foreground">
              {emptyCopy?.loadingLabel || "正在读取该用户的动态"}
            </p>
          </div>
        );
      }
    }
  } else {
    body = (
      <>
        {groups.map((group) => (
          <section key={group.key} aria-label={group.label}>
            <div
              data-anchor={"day:" + group.key}
              className={cn(
                "flex items-center gap-2.5 px-4 pb-0.5",
                density === "compact" ? "pt-3" : density === "spacious" ? "pt-5" : "pt-4",
              )}
            >
              <span className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground/70">
                {group.label}
              </span>
              <div data-day-rule className="relative flex min-w-0 flex-1 items-center">
                <Separator className="flex-1 bg-foreground/8" />
              </div>
            </div>
            {group.posts.map((post) => {
              const feedKeyValue = post.feedKey || activeFeedKey;
              const person = personMap.get(feedKeyValue);
              const platform = post.feedPlatform || person?.platform || post.platform || "xueqiu";
              const displayName =
                person?.name ||
                post.feedName ||
                post.authorName ||
                (platform === "x"
                  ? "@" + (person?.id || "")
                  : platform === "weibo"
                    ? "微博用户"
                    : "雪球用户");
              const anchorKey = feedKeyValue + ":" + post.id;
              return (
                <PostRow
                  key={anchorKey}
                  post={post.feedKey === feedKeyValue ? post : { ...post, feedKey: feedKeyValue }}
                  person={person}
                  platform={platform}
                  displayName={displayName}
                  query={query}
                  density={density}
                  showAvatar={isAllFeed || showSingleSourceAvatars}
                  translateEnabled={translateEnabled}
                  onOpen={onOpen}
                  anchorKey={anchorKey}
                  kbdFocused={focusedKey === anchorKey}
                  hiddenMediaKeys={hiddenMediaKeys}
                  onHideMedia={onHideMedia}
                  columnPlatform={columnPlatform}
                />
              );
            })}
          </section>
        ))}

        <div className="py-4 text-center text-[10.5px] text-muted-foreground/80" aria-live="polite">
          {loadingMore
            ? "正在加载更早动态…"
            : loadMoreDone
              ? "没有更早的内容了"
              : <button type="button" className="cursor-pointer text-muted-foreground/80 hover:text-foreground transition-colors" onClick={onScrollNearEnd}>继续下滑加载更早动态</button>}
        </div>
      </>
    );
  }

  const cueLabel = showFreshCue ? "已更新 " + freshCount + " 条" : "";
  const showSyncingCue = refreshing && posts.length > 0 && !showFreshCue;

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={bindScroller}
        data-scroll-sync-key={scrollSyncKey}
        className="reader-scrollbar absolute inset-0 overflow-x-hidden overflow-y-auto overscroll-contain pb-3 [overflow-anchor:none]"
        onWheel={() => {
          holdingPinRef.current = false;
        }}
        onPointerDown={() => {
          holdingPinRef.current = false;
        }}
        onTouchStart={() => {
          holdingPinRef.current = false;
        }}
        onKeyDown={() => {
          holdingPinRef.current = false;
        }}
        onScroll={(event) => {
          const el = event.currentTarget;
          if (el.clientHeight === 0) return;
          scrollTopRef.current = el.scrollTop;
          const nextCue = shouldShowFreshCue(freshCountRef.current, el.scrollTop);
          setShowFreshCue((prev) => (prev === nextCue ? prev : nextCue));
          if (
            !loadingMore &&
            !loadMoreDone &&
            !refreshing &&
            posts.length > 0 &&
            el.scrollHeight - el.scrollTop - el.clientHeight < 240
          ) {
            onScrollNearEnd();
          }
          if (el.dataset.syncScrolling === "1") {
            // 同步滚动跟随列同步更新锚点，防止随后 ResizeObserver 把该列拉回旧位置引发反向跳动。
            captureAnchor();
            lastScrollRef.current = el.scrollTop;
            return;
          }
          if (
            flyingToTopRef.current ||
            applyingAnchorRef.current ||
            restoringRef.current ||
            holdingPinRef.current ||
            suppressJumpAckRef.current
          ) {
            lastScrollRef.current = el.scrollTop;
            return;
          }
          const snap = captureAnchor();
          if (el.scrollTop <= NEAR_TOP_PX) {
            pinTopRef.current = false;
            if (freshCount > 0) {
              const fallback = isAllFeed ? "" : activeFeedKey;
              const keys = new Set<string>();
              for (const post of posts) {
                const key = String(post.feedKey || fallback || "");
                const id = String(post.id || "");
                const fresh = timelineFresh[key];
                if (key && id && Array.isArray(fresh) && fresh.includes(id)) keys.add(key);
              }
              if (keys.size) onAcknowledgeLatest([...keys]);
            }
          } else if (el.scrollTop > lastScrollRef.current + 2) {
            pinTopRef.current = false;
          }
          lastScrollRef.current = el.scrollTop;
          persistAnchor(snap);
        }}
      >
        <div
          key={slide.key}
          className={cn(
            slide.dir === "from-right" && "feed-slide-from-right",
            slide.dir === "from-left" && "feed-slide-from-left",
          )}
        >
          {body}
        </div>
      </div>
      {showSyncingCue ? (
        <div
          role="status"
          aria-live="polite"
          className="fresh-cue pointer-events-none absolute top-2.5 left-1/2 z-20 inline-flex h-7 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border/80 bg-popover px-3 text-[11px] font-medium tracking-[0.01em] text-foreground"
        >
          <RefreshCw className="size-3 animate-spin text-primary" strokeWidth={2.1} aria-hidden="true" />
          <span>正在同步最新动态…</span>
        </div>
      ) : null}
      {showFreshCue ? (
        <button
          type="button"
          className="fresh-cue absolute top-3 left-1/2 z-20 inline-flex h-7 -translate-x-1/2 cursor-pointer items-center gap-1 rounded-full bg-primary px-3 text-[11.5px] font-medium tracking-[0.01em] text-primary-foreground hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          aria-label={cueLabel + "，滚动到最新"}
          onClick={jumpToLatest}
        >
          <ArrowUp className="size-3.5" strokeWidth={2.25} aria-hidden="true" />
          {cueLabel}
        </button>
      ) : null}
    </div>
  );
}
