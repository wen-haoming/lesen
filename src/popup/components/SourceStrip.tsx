import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
} from "react";
import { ChevronDown, LayoutList, Plus, RefreshCw, Search, Settings, X } from "lucide-react";
import { AvatarBadge } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { FeedPerson, Platform } from "@/lib/config";
import {
  DEFAULT_DOCK_SPRING,
  computeDockTargetScale,
  computeDockTransforms,
  computeRevealScrollLeft,
  stepSpring,
  type SpringState,
} from "@/lib/dock-spring";
import { platformShort } from "@/lib/format";
import { sourceHasFreshUpdate } from "@/lib/source-update";
import { SOURCE_AVATAR_FULL } from "@/lib/source-strip-layout";
import { cn } from "@/lib/utils";
import { Avatar } from "./Avatar";

const AVATAR_SIZE = SOURCE_AVATAR_FULL;
const DOCK_SPRING_CONFIG = {
  ...DEFAULT_DOCK_SPRING,
  baseSize: AVATAR_SIZE,
};
const PLATFORM_ORDER: readonly Platform[] = ["xueqiu", "weibo", "x"];

/** 红点表示这条源还有比上次刷新更新的内容；刷新到最新后收掉。 */
function showSourceDot(
  person: FeedPerson,
  timelines: Record<string, unknown[]>,
  timelineAck: Record<string, number>,
) {
  return sourceHasFreshUpdate(timelines[person.key], timelineAck[person.key] || 0);
}

function platformFilterLabel(platform: Platform | "all"): string {
  if (platform === "all") return "全部";
  if (platform === "xueqiu") return "雪球";
  if (platform === "weibo") return "微博";
  return "X";
}

/**
 * 信息源横排：
 * - 固定 28px 舒适点击尺寸，不再把头像压缩成难以点中的小圆点；
 * - 超出宽度时支持触控板与鼠标滚轮横向丝滑滚动，并带左右边缘渐隐提示；
 * - 鼠标悬停带 macOS Dock 风格的平滑放大与邻近联动动效；
 * - 支持拖拽排序、Alt+←/→ 键盘排序、悬停右上角 × / 右键移除；
 * - 订阅较多时右侧提供「全部」弹出面板，支持按平台筛选与名称搜索。
 */
export function SourceStrip({
  feedList,
  activeFeedKey,
  isAllFeed,
  refreshing,
  timelines,
  timelineAck,
  syncLabel,
  onSelectAll,
  onSelectFeed,
  onRemoveFeed,
  onReorderFeed,
  onAdd,
  onRefresh,
  onOpenSettings,
}: {
  feedList: FeedPerson[];
  activeFeedKey: string;
  isAllFeed: boolean;
  refreshing: boolean;
  timelines: Record<string, unknown[]>;
  timelineAck: Record<string, number>;
  syncLabel: string;
  onSelectAll: () => void;
  onSelectFeed: (key: string) => void;
  onRemoveFeed: (key: string) => void;
  onReorderFeed?: (fromKey: string, toKey: string) => void;
  onAdd: () => void;
  onRefresh?: () => void;
  onOpenSettings?: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef(new Map<string, HTMLDivElement>());
  const feedListRef = useRef(feedList);
  feedListRef.current = feedList;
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
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const draggingKeyRef = useRef<string | null>(null);
  draggingKeyRef.current = draggingKey;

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
    const items = feedListRef.current;
    if (!container || !items.length || draggingKeyRef.current) {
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
    if (rafIdRef.current !== null || draggingKeyRef.current) return;
    lastFrameRef.current = 0;
    rafIdRef.current = requestAnimationFrame(runDockFrame);
  }, [runDockFrame]);

  const handleDockPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerType !== "mouse" || draggingKeyRef.current) return;
      if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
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
      for (const item of feedListRef.current) {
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
    const observer = new ResizeObserver(updateScrollState);
    observer.observe(el);
    return () => observer.disconnect();
  }, [feedList.length, updateScrollState]);

  useEffect(() => {
    const activeKeys = new Set(feedList.map((item) => item.key));
    for (const key of springsRef.current.keys()) {
      if (!activeKeys.has(key)) springsRef.current.delete(key);
    }
  }, [feedList]);

  useEffect(() => {
    if (isAllFeed || !activeFeedKey) return;
    revealAvatarInStrip(activeFeedKey);
  }, [activeFeedKey, isAllFeed, revealAvatarInStrip]);

  useEffect(() => {
    if (draggingKey) resetDockTransforms();
  }, [draggingKey, resetDockTransforms]);

  useEffect(() => resetDockTransforms, [resetDockTransforms]);

  const handleWheel = useCallback((event: WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth + 4) return;
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    }
  }, []);

  const canReorder = Boolean(onReorderFeed && feedList.length > 1);
  const handleDropOn = useCallback(
    (targetKey: string, event: DragEvent) => {
      event.preventDefault();
      const sourceKey = draggingKey || event.dataTransfer.getData("text/plain");
      setDraggingKey(null);
      setDragOverKey(null);
      if (sourceKey && targetKey && sourceKey !== targetKey) {
        onReorderFeed?.(sourceKey, targetKey);
      }
    },
    [draggingKey, onReorderFeed],
  );
  const handleKeyReorder = useCallback(
    (key: string, event: KeyboardEvent) => {
      if (!canReorder || !event.altKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const idx = feedList.findIndex((item) => item.key === key);
      if (idx < 0) return;
      const nextIdx = event.key === "ArrowLeft" ? idx - 1 : idx + 1;
      if (nextIdx < 0 || nextIdx >= feedList.length) return;
      event.preventDefault();
      onReorderFeed?.(key, feedList[nextIdx].key);
    },
    [canReorder, feedList, onReorderFeed],
  );

  const maskStyle = useMemo<CSSProperties | undefined>(() => {
    if (!scrollState.canLeft && !scrollState.canRight) return undefined;
    const leftStop = scrollState.canLeft ? "transparent 0%, black 16px" : "black 0%";
    const rightStop = scrollState.canRight
      ? "black calc(100% - 16px), transparent 100%"
      : "black 100%";
    const gradient = `linear-gradient(to right, ${leftStop}, ${rightStop})`;
    return { maskImage: gradient, WebkitMaskImage: gradient };
  }, [scrollState.canLeft, scrollState.canRight]);

  const showDirectoryTrigger = scrollState.overflows || feedList.length > 6;
  const showChromeActions = Boolean(onRefresh && onOpenSettings);

  return (
    <TooltipProvider delayDuration={280}>
      <div className="flex h-[58px] shrink-0 items-center gap-1.5 px-4">
        <div
          className="flex min-w-0 flex-1 items-center gap-1 self-stretch"
          role="tablist"
          aria-label="信息源"
          aria-disabled={refreshing ? "true" : "false"}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                role="tab"
                aria-selected={isAllFeed}
                aria-label="聚合全部信息源"
                disabled={refreshing || !feedList.length}
                onClick={onSelectAll}
                data-active={isAllFeed ? "true" : "false"}
                style={{ width: AVATAR_SIZE, height: AVATAR_SIZE }}
                className={cn(
                  "rail-avatar shrink-0 self-center rounded-full p-0",
                  "bg-foreground/[0.05] text-muted-foreground",
                  "transition-[color,background-color,transform] duration-[180ms] ease-[var(--ease-out)] motion-reduce:transition-none",
                  "hover:scale-[1.1] hover:bg-foreground/[0.08] hover:text-foreground active:scale-95 motion-reduce:hover:scale-100",
                  "disabled:pointer-events-none disabled:opacity-75",
                  isAllFeed && "text-foreground",
                )}
              >
                <LayoutList className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={10}>全部信息流</TooltipContent>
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
            {feedList.map((person) => (
              <SourceAvatarButton
                key={person.key}
                refCallback={(node) => {
                  if (node) itemRefs.current.set(person.key, node);
                  else itemRefs.current.delete(person.key);
                }}
                person={person}
                active={!isAllFeed && person.key === activeFeedKey}
                size={AVATAR_SIZE}
                refreshing={refreshing}
                showDot={showSourceDot(person, timelines, timelineAck)}
                withTooltip
                draggable={canReorder}
                anyDragging={draggingKey !== null}
                dragging={draggingKey === person.key}
                dragOver={dragOverKey === person.key && draggingKey !== person.key}
                onDragStart={(event) => {
                  setDraggingKey(person.key);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", person.key);
                }}
                onDragOver={(event) => {
                  if (!canReorder) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  if (dragOverKey !== person.key) setDragOverKey(person.key);
                }}
                onDragLeave={() => {
                  if (dragOverKey === person.key) setDragOverKey(null);
                }}
                onDrop={(event) => handleDropOn(person.key, event)}
                onDragEnd={() => {
                  setDraggingKey(null);
                  setDragOverKey(null);
                }}
                onKeyDown={(event) => handleKeyReorder(person.key, event)}
                onSelect={(key) => {
                  onSelectFeed(key);
                  revealAvatarInStrip(key);
                }}
                onRemove={onRemoveFeed}
              />
            ))}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {showDirectoryTrigger ? (
            <Popover
              open={cardOpen}
              onOpenChange={(next) => {
                if (!draggingKey) setCardOpen(next);
              }}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={
                    scrollState.hiddenRight > 0
                      ? `右侧还有 ${scrollState.hiddenRight} 个信息源未显示，共 ${feedList.length} 个，点击展开全部`
                      : `展开全部 ${feedList.length} 个信息源`
                  }
                  title={
                    scrollState.hiddenRight > 0
                      ? `右侧还有 ${scrollState.hiddenRight} 个 · 共 ${feedList.length} 个`
                      : `共 ${feedList.length} 个信息源`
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
                    {scrollState.hiddenRight > 0 ? `+${scrollState.hiddenRight}` : feedList.length}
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
                <AllSourcesCard
                  feedList={feedList}
                  activeFeedKey={activeFeedKey}
                  isAllFeed={isAllFeed}
                  refreshing={refreshing}
                  timelines={timelines}
                  timelineAck={timelineAck}
                  canReorder={canReorder}
                  draggingKey={draggingKey}
                  dragOverKey={dragOverKey}
                  onDragStart={(key, event) => {
                    setDraggingKey(key);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", key);
                  }}
                  onDragOver={(key, event) => {
                    if (!canReorder) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    if (dragOverKey !== key) setDragOverKey(key);
                  }}
                  onDragLeave={(key) => {
                    if (dragOverKey === key) setDragOverKey(null);
                  }}
                  onDrop={handleDropOn}
                  onDragEnd={() => {
                    setDraggingKey(null);
                    setDragOverKey(null);
                  }}
                  onSelect={(key) => {
                    onSelectFeed(key);
                    setCardOpen(false);
                  }}
                  onRemove={onRemoveFeed}
                />
              </PopoverContent>
            </Popover>
          ) : null}

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="添加信息源"
                onClick={onAdd}
                className="size-7 shrink-0 rounded-[9px] text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
              >
                <Plus className="size-3.5" strokeWidth={1.75} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>添加雪球、微博或 X 信息源</TooltipContent>
          </Tooltip>

          {showChromeActions ? (
            <HeaderActions
              syncLabel={syncLabel}
              refreshing={refreshing}
              onRefresh={onRefresh!}
              onOpenSettings={onOpenSettings!}
            />
          ) : null}
        </div>
      </div>
    </TooltipProvider>
  );
}

/** 侧栏顶栏：刷新图标和「更新于」合成一颗按钮；弹窗仍用左侧竖栏。 */
function HeaderActions({
  syncLabel,
  refreshing,
  onRefresh,
  onOpenSettings,
}: {
  syncLabel: string;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenSettings: () => void;
}) {
  const prefix = "更新于 ";
  const face = syncLabel.startsWith(prefix) ? syncLabel.slice(prefix.length) : syncLabel;
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            aria-label={"刷新最新帖子，" + syncLabel}
            disabled={refreshing}
            onClick={onRefresh}
            className="h-7 shrink-0 gap-1 rounded-[9px] px-1.5 text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} strokeWidth={1.75} />
            <span className="tnum text-[10px] font-medium tracking-[0.01em]">{face}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          刷新最新帖子
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="打开设置"
            onClick={onOpenSettings}
            className="size-7 shrink-0 rounded-[9px] text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <Settings className="size-3.5" strokeWidth={1.75} />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          设置
        </TooltipContent>
      </Tooltip>
    </>
  );
}

/** 格子按整行取高，滚动停在行边界上，避免头像被切成半圆。 */
const SOURCE_GRID_COLS = 4;
const SOURCE_GRID_ROW_WITH_PLATFORM = 86;
const SOURCE_GRID_ROW_COMPACT = 74;
const SOURCE_GRID_GAP = 6;
const SOURCE_GRID_VISIBLE_ROWS = 4;

function sourceGridMaxHeight(count: number, rowHeight: number) {
  const rows = Math.min(SOURCE_GRID_VISIBLE_ROWS, Math.ceil(count / SOURCE_GRID_COLS));
  if (rows <= 0) return 0;
  return rows * rowHeight + (rows - 1) * SOURCE_GRID_GAP;
}

function AllSourcesCard({
  feedList,
  activeFeedKey,
  isAllFeed,
  refreshing,
  timelines,
  timelineAck,
  canReorder,
  draggingKey,
  dragOverKey,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onSelect,
  onRemove,
}: {
  feedList: FeedPerson[];
  activeFeedKey: string;
  isAllFeed: boolean;
  refreshing: boolean;
  timelines: Record<string, unknown[]>;
  timelineAck: Record<string, number>;
  canReorder: boolean;
  draggingKey: string | null;
  dragOverKey: string | null;
  onDragStart: (key: string, event: DragEvent) => void;
  onDragOver: (key: string, event: DragEvent) => void;
  onDragLeave: (key: string) => void;
  onDrop: (key: string, event: DragEvent) => void;
  onDragEnd: () => void;
  onSelect: (key: string) => void;
  onRemove: (key: string) => void;
}) {
  const [platformFilter, setPlatformFilter] = useState<Platform | "all">("all");
  const [filterQuery, setFilterQuery] = useState("");

  const presentPlatforms = useMemo(() => {
    const set = new Set<Platform>();
    for (const item of feedList) set.add(item.platform);
    return PLATFORM_ORDER.filter((p) => set.has(p));
  }, [feedList]);

  const filteredList = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return feedList.filter((item) => {
      if (platformFilter !== "all" && item.platform !== platformFilter) return false;
      if (!q) return true;
      return (
        String(item.name || "").toLowerCase().includes(q) ||
        String(item.id || "").toLowerCase().includes(q)
      );
    });
  }, [feedList, filterQuery, platformFilter]);

  const isFiltered = platformFilter !== "all" || filterQuery.trim().length > 0;
  const allowCardDrag = canReorder && !isFiltered;
  const showPlatformLabel = platformFilter === "all" && presentPlatforms.length > 1;
  const gridRowHeight = showPlatformLabel
    ? SOURCE_GRID_ROW_WITH_PLATFORM
    : SOURCE_GRID_ROW_COMPACT;

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between px-3 pb-1.5 pt-2.5">
        <p className="text-[12px] font-medium tracking-[0.01em] text-foreground">
          全部信息源
          {allowCardDrag ? (
            <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
              拖动可排序
            </span>
          ) : null}
        </p>
        <p className="tnum text-[11px] text-muted-foreground">
          {isFiltered ? `${filteredList.length}/${feedList.length}` : feedList.length}
        </p>
      </div>

      <div className="flex flex-col gap-1.5 px-2.5 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="text"
            value={filterQuery}
            onChange={(event) => setFilterQuery(event.target.value)}
            placeholder="搜索已订阅昵称或 ID"
            aria-label="搜索已订阅信息源"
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

        {presentPlatforms.length > 1 ? (
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="按平台筛选">
            {(["all", ...presentPlatforms] as const).map((plat) => {
              const selected = platformFilter === plat;
              return (
                <button
                  key={plat}
                  type="button"
                  onClick={() => setPlatformFilter(plat)}
                  className={cn(
                    "h-6 rounded-full px-2 text-[10.5px] font-medium transition-[color,background-color,transform] duration-[140ms] ease-[var(--ease-out)] active:scale-[0.96]",
                    selected
                      ? "bg-primary text-primary-foreground"
                      : "bg-foreground/[0.06] text-muted-foreground hover:bg-foreground/[0.11] hover:text-foreground",
                  )}
                >
                  {platformFilterLabel(plat)}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <div className="px-1.5 pb-2">
        {filteredList.length ? (
          <div
            className="reader-scrollbar grid grid-cols-4 snap-y snap-proximity overflow-y-auto overscroll-contain"
            style={{
              maxHeight: sourceGridMaxHeight(filteredList.length, gridRowHeight),
              gridAutoRows: gridRowHeight,
              gap: SOURCE_GRID_GAP,
            }}
            role="group"
            aria-label="全部信息源"
          >
            {filteredList.map((person) => {
              const active = !isAllFeed && person.key === activeFeedKey;
              const name = person.name || person.id;
              const label = name + " · " + platformShort(person.platform);
              const dragging = draggingKey === person.key;
              const dragOver = dragOverKey === person.key && draggingKey !== person.key;
              return (
                <div
                  key={person.key}
                  draggable={allowCardDrag && !refreshing}
                  onDragStart={(event) => onDragStart(person.key, event)}
                  onDragOver={(event) => onDragOver(person.key, event)}
                  onDragLeave={() => onDragLeave(person.key)}
                  onDrop={(event) => onDrop(person.key, event)}
                  onDragEnd={onDragEnd}
                  className={cn(
                    "group/card relative h-full min-w-0 snap-start rounded-[10px] transition-[opacity,transform] duration-[150ms] ease-[var(--ease-out)]",
                    allowCardDrag && "cursor-grab active:cursor-grabbing",
                    dragging && "scale-95 opacity-45",
                    dragOver && "ring-2 ring-primary/70",
                  )}
                >
                  <button
                    type="button"
                    aria-label={label}
                    aria-current={active ? "true" : undefined}
                    disabled={refreshing}
                    className={cn(
                      "flex size-full min-w-0 flex-col items-center justify-center gap-1 rounded-[10px] px-1 py-1.5 text-muted-foreground transition-colors",
                      "hover:bg-accent hover:text-accent-foreground",
                      "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      "disabled:pointer-events-none disabled:opacity-75",
                      active && "text-foreground",
                    )}
                    onClick={() => onSelect(person.key)}
                    onContextMenu={(event) => {
                      if (!person.pinned) return;
                      event.preventDefault();
                      onRemove(person.key);
                    }}
                  >
                    <span
                      className="rail-avatar relative size-9 shrink-0 rounded-full transition-transform duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/card:scale-110 motion-reduce:transition-none motion-reduce:group-hover/card:scale-100"
                      data-active={active ? "true" : "false"}
                    >
                      <Avatar
                        name={name}
                        avatar={person.avatar}
                        platform={person.platform}
                        className="size-full"
                      />
                      {showSourceDot(person, timelines, timelineAck) ? (
                        <AvatarBadge className="size-2 bg-primary ring-2 ring-background" aria-hidden="true" />
                      ) : null}
                    </span>
                    <span
                      className="block w-full shrink-0 truncate text-center text-[10.5px] font-medium leading-[15px] text-foreground/90"
                      title={name}
                    >
                      {name}
                    </span>
                    {showPlatformLabel ? (
                      <span className="block shrink-0 text-[9.5px] leading-[13px] tracking-[0.04em] text-muted-foreground/70">
                        {platformShort(person.platform)}
                      </span>
                    ) : null}
                  </button>
                  {person.pinned && !refreshing && !draggingKey ? (
                    <button
                      type="button"
                      aria-label={`移除订阅 ${name}`}
                      title={`移除 ${name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onRemove(person.key);
                      }}
                      className="pointer-events-none absolute top-0.5 right-0.5 z-10 grid size-4 place-items-center rounded-full bg-foreground/80 text-background opacity-0 transition-[opacity,background-color,transform] duration-[140ms] ease-[var(--ease-out)] hover:bg-destructive hover:text-destructive-foreground active:scale-90 group-hover/card:pointer-events-auto group-hover/card:opacity-100 group-focus-within/card:pointer-events-auto group-focus-within/card:opacity-100"
                    >
                      <X className="size-2.5" strokeWidth={2.5} />
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="py-6 text-center text-[11px] text-muted-foreground">没有匹配的订阅</p>
        )}
      </div>
    </div>
  );
}

function SourceAvatarButton({
  refCallback,
  person,
  active,
  size,
  refreshing,
  showDot,
  withTooltip,
  draggable,
  anyDragging,
  dragging,
  dragOver,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onKeyDown,
  onSelect,
  onRemove,
}: {
  refCallback?: (node: HTMLDivElement | null) => void;
  person: FeedPerson;
  active: boolean;
  size: number;
  refreshing: boolean;
  showDot: boolean;
  withTooltip: boolean;
  draggable?: boolean;
  anyDragging?: boolean;
  dragging?: boolean;
  dragOver?: boolean;
  onDragStart?: (event: DragEvent) => void;
  onDragOver?: (event: DragEvent) => void;
  onDragLeave?: () => void;
  onDrop?: (event: DragEvent) => void;
  onDragEnd?: () => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  onSelect: (key: string) => void;
  onRemove: (key: string) => void;
}) {
  const name = person.name || person.id;
  const label = name + " · " + platformShort(person.platform);
  const button = (
    <div
      ref={refCallback}
      draggable={Boolean(draggable && !refreshing)}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={cn(
        "group/avatar relative shrink-0 rounded-full will-change-transform transition-opacity duration-[150ms]",
        draggable && !refreshing && "cursor-grab active:cursor-grabbing",
        dragging && "z-20 scale-90 opacity-45",
        dragOver && "ring-2 ring-primary ring-offset-1 ring-offset-background",
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        role="tab"
        aria-selected={active}
        aria-label={label}
        data-active={active ? "true" : "false"}
        disabled={refreshing}
        style={{ width: size, height: size }}
        className={cn(
          "rail-avatar relative shrink-0 rounded-full p-0",
          "transition-[opacity,transform] duration-[120ms] ease-[var(--ease-out)] active:scale-[0.94] motion-reduce:transition-none",
          "disabled:pointer-events-none disabled:opacity-75",
          active ? "" : "opacity-90 hover:opacity-100",
          "[&_[data-slot=avatar-fallback]]:text-[10px]",
        )}
        onClick={() => onSelect(person.key)}
        onKeyDown={onKeyDown}
        onContextMenu={(event) => {
          if (!person.pinned) return;
          event.preventDefault();
          onRemove(person.key);
        }}
      >
        <Avatar name={name} avatar={person.avatar} platform={person.platform} />
        {showDot ? (
          <AvatarBadge
            className="size-2 bg-primary ring-2 ring-background"
            aria-hidden="true"
          />
        ) : null}
      </Button>
      {person.pinned && !refreshing && !anyDragging ? (
        <button
          type="button"
          aria-label={`移除订阅 ${name}`}
          title={`移除 ${name}`}
          onClick={(event) => {
            event.stopPropagation();
            onRemove(person.key);
          }}
          className="pointer-events-none absolute -top-1 -right-1 z-10 grid size-3.5 place-items-center rounded-full bg-foreground/85 text-background opacity-0 transition-[opacity,background-color,transform] duration-[140ms] ease-[var(--ease-out)] hover:bg-destructive hover:text-destructive-foreground active:scale-90 group-hover/avatar:pointer-events-auto group-hover/avatar:opacity-100 group-focus-within/avatar:pointer-events-auto group-focus-within/avatar:opacity-100"
        >
          <X className="size-2.5" strokeWidth={2.5} />
        </button>
      ) : null}
    </div>
  );

  if (!withTooltip) return button;

  return (
    <Tooltip open={anyDragging ? false : undefined}>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={10}>
        {draggable ? `${label} · 拖动排序` : label}
      </TooltipContent>
    </Tooltip>
  );
}
