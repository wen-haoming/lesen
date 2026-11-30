import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { DisplayDensity } from "@/hooks/useReader";
import type { FeedPerson } from "@/lib/config";
import type { Post } from "@/lib/sanitize";
import { formatSquareError } from "@/lib/square-data";
import { cn } from "@/lib/utils";
import { Timeline } from "./Timeline";

const EMPTY_FRESH = {};
const noop = () => {};

export type TopicChipItem = {
  rank: number;
  word: string;
  fullTitle: string;
};

/**
 * 广场三平台（微博 / X / 雪球）共用的话题壳组件：
 * 统一榜单状态条、单选热搜芯片网格、展开收起动效、错误重试条与时间线。
 */
export function TopicPanelShell({
  chipsId,
  chipsLabel,
  chipGridClass,
  items,
  totalItems,
  selected,
  expanded,
  onSelect,
  onToggleExpanded,
  rankError,
  rankStale,
  rankNeedsLogin,
  rankNeedsLoginText,
  rankRestricted,
  loginButtonLabel,
  onLogin,
  emptyTitle,
  emptyDescription,
  topicError,
  topicStale,
  topicNeedsLogin,
  topicNeedsLoginText,
  topicRestricted,
  canRetryTopic,
  onRetryTopic,
  preview,
  posts,
  feedList,
  timelines,
  topicKey,
  density,
  translateEnabled,
  loadingMore,
  refreshing,
  loadMoreDone,
  onOpen,
  onScrollNearEnd,
  columnPlatform,
  emptyCopy,
}: {
  chipsId: string;
  chipsLabel: string;
  chipGridClass: string;
  items: TopicChipItem[];
  totalItems: number;
  selected: string;
  expanded: boolean;
  onSelect: (word: string) => void;
  onToggleExpanded: () => void;
  rankError: string;
  rankStale: boolean;
  rankNeedsLogin: boolean;
  rankNeedsLoginText: string;
  rankRestricted: boolean;
  loginButtonLabel: string;
  onLogin: () => void;
  emptyTitle: string;
  emptyDescription: string;
  topicError: string;
  topicStale: boolean;
  topicNeedsLogin: boolean;
  topicNeedsLoginText: string;
  topicRestricted: boolean;
  canRetryTopic: boolean;
  onRetryTopic: () => void;
  preview: boolean;
  posts: Post[];
  feedList: FeedPerson[];
  timelines: Record<string, unknown[]>;
  topicKey: string;
  density: DisplayDensity;
  translateEnabled: boolean;
  loadingMore: boolean;
  refreshing: boolean;
  loadMoreDone: boolean;
  onOpen: (post: Post) => void;
  onScrollNearEnd: () => void;
  columnPlatform: string;
  emptyCopy: { noPostsDescription: string; loadingLabel: string };
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      {rankError || rankStale || rankNeedsLogin ? (
        <div
          role="status"
          className="shrink-0 border-b border-border/60 px-4 py-2 text-[11px] text-muted-foreground"
        >
          {rankNeedsLogin ? rankNeedsLoginText : formatSquareError(rankError)}
          {rankStale ? " 当前保留上次榜单，并非最新数据。" : ""}
          {rankRestricted ? " 请求受限，请稍后刷新榜单。" : ""}
          {rankNeedsLogin ? (
            <Button variant="outline" size="sm" className="ml-2 h-6 text-[11px]" onClick={onLogin}>
              {loginButtonLabel}
            </Button>
          ) : null}
        </div>
      ) : null}
      {items.length ? (
        <div
          id={chipsId}
          role="group"
          aria-label={chipsLabel}
          className={cn(
            "reader-scrollbar grid shrink-0 gap-1 border-b border-border/60 px-3 py-1.5",
            chipGridClass,
            expanded && "max-h-40 overflow-y-auto overscroll-contain",
          )}
        >
          <TooltipProvider delayDuration={220}>
            {items.map((item) => (
              <Tooltip key={item.word}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={item.fullTitle}
                    aria-pressed={selected === item.word}
                    onClick={() => onSelect(item.word)}
                    className={cn(
                      "flex min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[10.5px] leading-5 transition-[color,background-color,transform] duration-[150ms] ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-primary",
                      selected === item.word
                        ? "bg-accent font-medium text-accent-foreground"
                        : "text-muted-foreground hover:bg-muted",
                    )}
                  >
                    <span className="tnum shrink-0 text-[10px] opacity-70">{item.rank}</span>
                    <span className="truncate">{item.word}</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  sideOffset={6}
                  className="max-w-[min(420px,calc(100vw-24px))] whitespace-normal leading-relaxed"
                >
                  {item.fullTitle}
                </TooltipContent>
              </Tooltip>
            ))}
          </TooltipProvider>
          {totalItems > 6 ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={chipsId}
              onClick={onToggleExpanded}
              className="flex min-w-0 items-center justify-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] leading-5 text-muted-foreground transition-[color,background-color,transform] duration-[150ms] ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] motion-reduce:active:scale-100"
            >
              {expanded ? "收起" : "更多"}
              <ChevronDown
                className={cn(
                  "size-3 transition-transform duration-[150ms] ease-[var(--ease-out)] motion-reduce:transition-none",
                  expanded && "rotate-180",
                )}
              />
            </button>
          ) : null}
        </div>
      ) : null}
      {!selected ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-8 py-12 text-center">
          <h3 className="text-[12px] font-semibold">{emptyTitle}</h3>
          <p className="max-w-64 text-[11px] leading-relaxed text-muted-foreground">
            {emptyDescription}
          </p>
        </div>
      ) : (
        <>
          {topicError || topicNeedsLogin || topicStale ? (
            <div
              role="status"
              className="shrink-0 border-b border-border/60 bg-muted/35 px-4 py-2 text-[11px] leading-relaxed text-muted-foreground"
            >
              {topicNeedsLogin ? topicNeedsLoginText : formatSquareError(topicError)}
              {topicStale ? " 当前保留上次帖子，并非最新数据。" : ""}
              {topicRestricted ? " 请求冷却中，请稍后重试。" : ""}
              {topicNeedsLogin ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="ml-2 h-6 text-[11px]"
                  onClick={onLogin}
                >
                  {loginButtonLabel}
                </Button>
              ) : null}
              {topicError && !topicRestricted ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-1 h-6 text-[11px]"
                  disabled={!canRetryTopic}
                  onClick={onRetryTopic}
                >
                  重试
                </Button>
              ) : null}
            </div>
          ) : null}
          {preview ? (
            <div className="flex flex-1 items-center justify-center px-8 py-12 text-center text-[11px] leading-relaxed text-muted-foreground">
              话题帖子仅能在真实扩展中读取，预览不会编造帖子。
            </div>
          ) : (
            <Timeline
              key={selected}
              posts={posts}
              feedList={feedList}
              timelines={timelines}
              activeFeedKey={topicKey}
              isAllFeed
              query=""
              density={density}
              translateEnabled={translateEnabled}
              loadingMore={loadingMore}
              refreshing={refreshing}
              loadMoreDone={loadMoreDone}
              timelineError={{}}
              onOpen={onOpen}
              onScrollNearEnd={onScrollNearEnd}
              timelineFresh={EMPTY_FRESH}
              onAcknowledgeLatest={noop}
              persistPositions={false}
              surface="home"
              columnPlatform={columnPlatform}
              emptyCopy={emptyCopy}
            />
          )}
        </>
      )}
    </div>
  );
}
