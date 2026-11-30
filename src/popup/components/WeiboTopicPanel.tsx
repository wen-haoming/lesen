import { useEffect, useMemo, useRef, useState } from "react";
import type { useReader } from "@/hooks/useReader";
import { useSquareData } from "@/hooks/useSquareData";
import { useWeiboTopic } from "@/hooks/useWeiboTopic";
import type { FeedPerson } from "@/lib/config";
import { emptySquareResource, trackSquareRefresh, WEIBO_HOT_RESOURCE } from "@/lib/square-data";
import { collapsedWeiboTopics, selectWeiboTopic } from "@/lib/weibo-topic-state";
import { TopicPanelShell } from "./TopicPanelShell";

const HOT_KEYS = [WEIBO_HOT_RESOURCE];
const SELECTION_KEY = "square.weibo.topic.selection";
function previousSelection() {
  try {
    return localStorage.getItem(SELECTION_KEY) || "";
  } catch {
    return "";
  }
}

export function WeiboTopicPanel({
  reader,
  active,
}: {
  reader: ReturnType<typeof useReader>;
  active: boolean;
}) {
  const preview = reader.state.previewMode;
  const squareData = useSquareData({ resourceKeys: HOT_KEYS, active, previewMode: preview });
  const { resources, refresh: refreshRank } = squareData;
  const rank = resources[WEIBO_HOT_RESOURCE] || emptySquareResource();
  const [selection, setSelection] = useState(previousSelection);
  const [topicRequested, setTopicRequested] = useState(
    () =>
      typeof document === "undefined" ||
      (document.documentElement.dataset.mode !== "home" &&
        typeof location !== "undefined" &&
        !location.pathname.endsWith("home.html")),
  );
  const [expanded, setExpanded] = useState(false);
  const [refreshingSquare, setRefreshingSquare] = useState(false);
  const selected = selectWeiboTopic(rank.items, selection);
  useEffect(() => {
    if (!selected) return;
    setSelection(selected);
    setTopicRequested(true);
    if (!preview) {
      try {
        localStorage.setItem(SELECTION_KEY, selected);
      } catch {
        /* 本机存储不可用时仍可切换话题。 */
      }
    }
  }, [selected, preview]);
  const { resource, refresh, loadMore } = useWeiboTopic({
    word: selected,
    active: active && topicRequested,
    previewMode: preview,
  });

  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const rankItemsRef = useRef(rank.items);
  rankItemsRef.current = rank.items;
  const refreshTopicRef = useRef(refresh);
  refreshTopicRef.current = refresh;

  useEffect(() => {
    if (!active || preview) return;
    const onRefreshSquare = () => {
      setRefreshingSquare(true);
      void trackSquareRefresh(async () => {
        try {
          const previousWord = selectedRef.current;
          await refreshRank();
          const latestItems =
            squareData.getSnapshot?.()[WEIBO_HOT_RESOURCE]?.items || rankItemsRef.current;
          const nextWord = selectWeiboTopic(latestItems, selectionRef.current);
          if (nextWord && nextWord === previousWord) {
            await refreshTopicRef.current();
          }
        } finally {
          setRefreshingSquare(false);
        }
      });
    };
    window.addEventListener("owlivo-refresh-square-hot", onRefreshSquare);
    return () => window.removeEventListener("owlivo-refresh-square-hot", onRefreshSquare);
  }, [active, preview, refreshRank, squareData]);

  const visibleItems = expanded ? rank.items : collapsedWeiboTopics(rank.items, selected, 5);
  const chipItems = useMemo(
    () =>
      visibleItems.map((item) => ({
        rank: item.rank,
        word: item.word,
        fullTitle: `${item.rank}. ${item.word} · 热度 ${item.heat}`,
      })),
    [visibleItems],
  );
  const topicKey = `weibo:topic:${selected}`;
  const feedList = useMemo<FeedPerson[]>(
    () => (selected ? [{ key: topicKey, id: selected, name: selected, platform: "weibo" }] : []),
    [selected, topicKey],
  );
  const timelines = useMemo(
    () => (resource.attempted ? { [topicKey]: resource.posts } : {}),
    [topicKey, resource.posts, resource.attempted],
  );
  const restricted = resource.retryAt > Date.now();
  const rankRestricted = rank.retryAt > Date.now();

  return (
    <TopicPanelShell
      chipsId="weibo-topic-chips"
      chipsLabel="单选热搜话题"
      chipGridClass="grid-cols-2 min-[480px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5"
      items={chipItems}
      totalItems={rank.items.length}
      selected={selected}
      expanded={expanded}
      onSelect={(word) => {
        setSelection(word);
        setTopicRequested(true);
      }}
      onToggleExpanded={() => setExpanded((value) => !value)}
      rankError={rank.error}
      rankStale={rank.stale}
      rankNeedsLogin={rank.needsLogin}
      rankNeedsLoginText="热搜榜需登录微博后重试。"
      rankRestricted={rankRestricted}
      loginButtonLabel="登录微博"
      onLogin={reader.openWeiboLogin}
      emptyTitle={rank.loading || !rank.attempted ? "正在读取热搜榜单" : "暂无可用热搜话题"}
      emptyDescription={
        preview
          ? "话题帖子仅能在真实扩展中读取，预览不会编造帖子。"
          : "榜单加载后将默认选中第一个话题，可刷新榜单重试。"
      }
      topicError={resource.error}
      topicStale={resource.stale}
      topicNeedsLogin={resource.needsLogin}
      topicNeedsLoginText="请登录微博后重试。"
      topicRestricted={restricted}
      canRetryTopic={Boolean(active && !preview && !resource.loading && !resource.loadingMore)}
      onRetryTopic={() => void refresh()}
      preview={preview}
      posts={resource.posts}
      feedList={feedList}
      timelines={timelines}
      topicKey={topicKey}
      density={reader.state.settings.density}
      translateEnabled={false}
      loadingMore={resource.loadingMore}
      refreshing={refreshingSquare || rank.loading || resource.loading}
      loadMoreDone={!resource.hasMore}
      onOpen={reader.openPost}
      onScrollNearEnd={() => void loadMore()}
      columnPlatform="square:weibo:topic"
      emptyCopy={{
        noPostsDescription: "该话题暂时没有可展示的帖子，可点击上方刷新重试。",
        loadingLabel: "正在读取微博话题帖子",
      }}
    />
  );
}
