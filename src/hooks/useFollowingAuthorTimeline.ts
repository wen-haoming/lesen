import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { RuntimeRequestContext } from "@/popup/ReaderApp";
import { sendRuntime } from "@/lib/chrome-api";
import type {
  FollowingAuthorTimelineResponse,
  FollowingFeedPlatform,
} from "@/lib/following-feed";
import type { Post } from "@/lib/sanitize";

export type AuthorTimelineResource = {
  posts: Post[];
  page: number;
  nextCursor: string;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  attempted: boolean;
  updatedAt: number;
  retryAt: number;
  error: string;
  needsLogin: boolean;
  platformPause: boolean;
};

const EMPTY_AUTHOR_TIMELINE: AuthorTimelineResource = {
  posts: [],
  page: 0,
  nextCursor: "",
  hasMore: true,
  loading: false,
  loadingMore: false,
  attempted: false,
  updatedAt: 0,
  retryAt: 0,
  error: "",
  needsLogin: false,
  platformPause: false,
};

type Sender = (message: Record<string, unknown>) => Promise<FollowingAuthorTimelineResponse>;

function mergeAuthorPosts(base: Post[], incoming: Post[]): Post[] {
  const byId = new Map<string, Post>();
  for (const post of base) {
    if (post?.id) byId.set(post.id, post);
  }
  for (const post of incoming) {
    if (!post?.id) continue;
    const prev = byId.get(post.id);
    byId.set(post.id, prev ? { ...prev, ...post } : post);
  }
  return Array.from(byId.values()).sort(
    (a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0),
  );
}

function createFollowingAuthorTimelineClient(sender: Sender) {
  let state: Record<string, AuthorTimelineResource> = {};
  const listeners = new Set<() => void>();
  const inFlight = new Map<string, Promise<void>>();

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const get = (key: string): AuthorTimelineResource => state[key] || EMPTY_AUTHOR_TIMELINE;

  const set = (key: string, next: AuthorTimelineResource) => {
    state = { ...state, [key]: next };
    emit();
  };

  const load = async (
    platform: FollowingFeedPlatform,
    authorId: string,
    opts: { more?: boolean; force?: boolean } = {},
  ) => {
    const id = String(authorId || "").trim();
    if (!id) return;
    const key = `${platform}:${id}`;
    const current = get(key);
    const more = opts.more === true;
    const force = opts.force === true;
    const now = Date.now();

    if (more) {
      if (!current.attempted || current.loading || current.loadingMore || !current.hasMore) return;
      if (current.retryAt > now) return;
      if (platform === "x" && !current.nextCursor) return;
    } else {
      if (current.loading) return;
      if (current.retryAt > now && (!force || current.platformPause)) return;
    }

    const nextPage = more ? Math.max(1, current.page) + 1 : 1;
    const cursor = more ? current.nextCursor : "";
    const flightKey = `${key}:${more ? `more:${nextPage}:${cursor}` : "first"}`;
    const existing = inFlight.get(flightKey);
    if (existing) return existing;

    set(key, {
      ...current,
      loading: more ? current.loading : true,
      loadingMore: more ? true : current.loadingMore,
      error: more ? current.error : "",
    });

    const task = (async () => {
      try {
        const response = await sender({
          type: "POPUP_FOLLOWING_AUTHOR_TIMELINE",
          platform,
          authorId: id,
          page: nextPage,
          ...(cursor ? { cursor } : {}),
          ...(force ? { force: true } : {}),
        });
        const latest = get(key);
        const nowDone = Date.now();
        if (response?.ok) {
          const incoming = Array.isArray(response.posts) ? response.posts : [];
          const merged = more
            ? mergeAuthorPosts(latest.posts, incoming)
            : mergeAuthorPosts(incoming, []);
          const nextCursor = String(response.nextCursor || "");
          const hasMore =
            platform === "x"
              ? Boolean(response.hasMore && nextCursor)
              : Boolean(response.hasMore);
          set(key, {
            posts: merged,
            page: Math.max(1, Number(response.page) || nextPage),
            nextCursor,
            hasMore,
            loading: false,
            loadingMore: false,
            attempted: true,
            updatedAt: Number(response.updatedAt) || nowDone,
            retryAt: 0,
            error: "",
            needsLogin: false,
            platformPause: false,
          });
          return;
        }
        const retryAfterMs = Math.max(0, Number(response?.retryAfterMs) || 0);
        const platformPause = response?.platformPause === true;
        const limited = response?.limited === true;
        set(key, {
          ...latest,
          loading: false,
          loadingMore: false,
          attempted: true,
          hasMore: limited ? false : latest.hasMore,
          retryAt: retryAfterMs > 0 ? nowDone + retryAfterMs : more ? nowDone + 15_000 : 0,
          error: String(response?.error || "作者动态加载失败，请稍后重试"),
          needsLogin: response?.needsLogin === true,
          platformPause,
        });
      } catch {
        const latest = get(key);
        set(key, {
          ...latest,
          loading: false,
          loadingMore: false,
          attempted: true,
          retryAt: Date.now() + 15_000,
          error: "作者动态加载失败，请稍后重试",
          needsLogin: false,
          platformPause: false,
        });
      } finally {
        inFlight.delete(flightKey);
      }
    })();

    inFlight.set(flightKey, task);
    return task;
  };

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => state,
    load,
  };
}

const clients = new WeakMap<Sender, ReturnType<typeof createFollowingAuthorTimelineClient>>();

function getClient(sender: Sender) {
  let client = clients.get(sender);
  if (!client) {
    client = createFollowingAuthorTimelineClient(sender);
    clients.set(sender, client);
  }
  return client;
}

export function useFollowingAuthorTimeline({
  platform,
  authorId,
  active,
  previewMode,
  seedPosts,
}: {
  platform: FollowingFeedPlatform;
  authorId: string;
  active: boolean;
  previewMode: boolean;
  seedPosts: Post[];
}) {
  const runtimeRequest = useContext(RuntimeRequestContext);
  const client = useMemo(
    () => getClient((runtimeRequest || sendRuntime) as Sender),
    [runtimeRequest],
  );
  const allResources = useSyncExternalStore(
    client.subscribe,
    client.getSnapshot,
    client.getSnapshot,
  );
  const key = authorId ? `${platform}:${authorId}` : "";
  const resource = key && !previewMode ? allResources[key] || EMPTY_AUTHOR_TIMELINE : EMPTY_AUTHOR_TIMELINE;
  const [, setClock] = useState(0);
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    if (!active || previewMode || !authorId) return;
    const current = client.getSnapshot()[`${platform}:${authorId}`];
    if (!current?.attempted) {
      void client.load(platform, authorId);
    }
  }, [active, authorId, client, platform, previewMode]);

  useEffect(() => {
    if (!active || previewMode || !authorId || resource.retryAt <= Date.now()) return;
    const timer = window.setTimeout(
      () => setClock((tick) => tick + 1),
      resource.retryAt - Date.now() + 1,
    );
    return () => window.clearTimeout(timer);
  }, [active, authorId, previewMode, resource.retryAt]);

  const posts = useMemo(() => {
    if (!authorId) return [];
    if (previewMode) return seedPosts;
    if (!resource.posts.length) return seedPosts;
    return mergeAuthorPosts(seedPosts, resource.posts);
  }, [authorId, previewMode, resource.posts, seedPosts]);

  const refresh = useCallback(async () => {
    if (!activeRef.current || previewMode || !authorId) return;
    await client.load(platform, authorId, { force: true });
  }, [authorId, client, platform, previewMode]);

  const loadMore = useCallback(async () => {
    if (!activeRef.current || previewMode || !authorId) return;
    await client.load(platform, authorId, { more: true });
  }, [authorId, client, platform, previewMode]);

  return {
    resource,
    posts,
    refresh,
    loadMore,
  };
}
