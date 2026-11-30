import type { FollowingFeedPlatform, FollowingFeedResponse } from "./following-feed";
import type { Post } from "./sanitize";

export type FollowingFeedResource = {
  posts: Post[];
  updatedAt: number;
  loading: boolean;
  loadingMore: boolean;
  attempted: boolean;
  error: string;
  needsLogin: boolean;
  stale: boolean;
  retryAt: number;
  cursor: string;
  hasMore: boolean;
};

export function emptyFollowingFeed(): FollowingFeedResource {
  return {
    posts: [],
    updatedAt: 0,
    loading: false,
    loadingMore: false,
    attempted: false,
    error: "",
    needsLogin: false,
    stale: false,
    retryAt: 0,
    cursor: "",
    hasMore: false,
  };
}

function mergePosts(existing: Post[], incoming: Post[], prepend: boolean): Post[] {
  const ordered = prepend ? [...incoming, ...existing] : [...existing, ...incoming];
  const seen = new Set<string>();
  const out: Post[] = [];
  for (const post of ordered) {
    if (!post?.id || seen.has(post.id)) continue;
    seen.add(post.id);
    out.push(post);
  }
  return out.slice(0, 400);
}

type Sender = (message: Record<string, unknown>) => Promise<FollowingFeedResponse>;

export function createFollowingFeedClient(sender: Sender, now: () => number = Date.now) {
  let state: Record<FollowingFeedPlatform, FollowingFeedResource> = {
    xueqiu: emptyFollowingFeed(),
    x: emptyFollowingFeed(),
    weibo: emptyFollowingFeed(),
  };
  const listeners = new Set<() => void>();
  const inflight = new Map<string, Promise<FollowingFeedResponse>>();

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const update = (
    platform: FollowingFeedPlatform,
    patch: Partial<FollowingFeedResource>,
  ) => {
    state = {
      ...state,
      [platform]: { ...state[platform], ...patch },
    };
    emit();
  };

  const load = async (
    platform: FollowingFeedPlatform,
    opts?: { active?: boolean; force?: boolean; more?: boolean; count?: number },
  ): Promise<FollowingFeedResponse | undefined> => {
    if (opts?.active === false) return undefined;
    const more = opts?.more === true;
    const force = opts?.force === true;
    const count =
      typeof opts?.count === "number" && Number.isInteger(opts.count) && opts.count >= 5 && opts.count <= 40
        ? opts.count
        : undefined;
    const current = state[platform];
    if (more && (!current.hasMore || !current.cursor || current.loading || current.loadingMore)) {
      return undefined;
    }
    if (!more && current.loading) return undefined;

    const flightKey = `${platform}:${more ? "more" : "first"}`;
    const pending = inflight.get(flightKey);
    if (pending) return pending;

    update(platform, {
      loading: !more,
      loadingMore: more,
      ...(force ? { error: "", needsLogin: false } : {}),
    });

    const task = (async () => {
      try {
        const response = await sender({
          type: "POPUP_FOLLOWING_FEED",
          platform,
          ...(more && current.cursor ? { cursor: current.cursor } : {}),
          ...(force ? { force: true } : {}),
          ...(count !== undefined ? { count } : {}),
        });
        const latest = state[platform];
        const retryAt =
          response?.retryAfterMs && response.retryAfterMs > 0
            ? now() + Number(response.retryAfterMs)
            : 0;
        if (response?.ok) {
          const incoming = Array.isArray(response.posts) ? response.posts : [];
          const nextPosts = more
            ? mergePosts(latest.posts, incoming, false)
            : incoming.length > 0
              ? incoming
              : latest.posts;
          update(platform, {
            posts: nextPosts,
            updatedAt: Number(response.updatedAt) || now(),
            loading: false,
            loadingMore: false,
            attempted: true,
            error: "",
            needsLogin: false,
            stale: false,
            retryAt,
            cursor: String(response.nextCursor || (more ? "" : latest.cursor)),
            hasMore: Boolean(response.hasMore && response.nextCursor),
          });
        } else {
          const fallbackPosts =
            !more && Array.isArray(response?.posts) && response.posts.length > 0
              ? response.posts
              : latest.posts;
          update(platform, {
            posts: fallbackPosts,
            updatedAt: Number(response?.updatedAt) || latest.updatedAt,
            loading: false,
            loadingMore: false,
            attempted: true,
            error: String(response?.error || "读取关注动态失败，请稍后重试"),
            needsLogin: response?.needsLogin === true,
            stale: Boolean(response?.stale || fallbackPosts.length > 0),
            retryAt,
            ...(more ? {} : { cursor: String(response?.nextCursor || latest.cursor) }),
          });
        }
        return response;
      } catch {
        const latest = state[platform];
        update(platform, {
          loading: false,
          loadingMore: false,
          attempted: true,
          error: "读取关注动态失败，请稍后重试",
          stale: latest.posts.length > 0,
        });
        return {
          ok: false,
          platform,
          posts: [],
          updatedAt: 0,
          hasMore: false,
          error: "读取关注动态失败，请稍后重试",
        };
      } finally {
        inflight.delete(flightKey);
      }
    })();

    inflight.set(flightKey, task);
    return task;
  };

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    load,
  };
}

let activeFeedRefreshes = 0;

export async function trackFollowingFeedRefresh<T>(task: () => Promise<T>): Promise<T> {
  activeFeedRefreshes += 1;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("owlivo:feed-busy", { detail: { busy: true } }));
  }
  try {
    return await task();
  } finally {
    activeFeedRefreshes = Math.max(0, activeFeedRefreshes - 1);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("owlivo:feed-busy", { detail: { busy: activeFeedRefreshes > 0 } }),
      );
    }
  }
}
