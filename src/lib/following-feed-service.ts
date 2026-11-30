import { sanitizeFeedPost, type Post } from "./sanitize";
import {
  validFollowingFeedParams,
  type FollowingFeedPlatform,
  type FollowingFeedResponse,
} from "./following-feed";

type Obj = Record<string, unknown>;
type Cache = {
  posts?: unknown[];
  updatedAt?: number;
  attemptedAt?: number;
  retryAt?: number;
  failure?: boolean;
  needsLogin?: boolean;
  platformPause?: boolean;
  hasMore?: boolean;
  nextCursor?: string;
  error?: string;
};

type FetchPageResult = {
  posts: Post[];
  nextCursor?: string;
  hasMore: boolean;
};

type Dependencies = {
  fetchXueqiu: (cursor: string, force: boolean, count?: number) => Promise<FetchPageResult>;
  fetchWeibo: (cursor: string, force: boolean, count?: number) => Promise<FetchPageResult>;
  fetchX: (cursor: string, force: boolean, count?: number) => Promise<FetchPageResult>;
  readCache: (key: string) => Promise<Cache | undefined>;
  writeCache: (key: string, value: Cache) => Promise<void>;
  now?: () => number;
};

const FEED_CACHE_MS_BY_PLATFORM: Record<FollowingFeedPlatform, number> = {
  xueqiu: 2 * 60 * 1000,
  weibo: 2 * 60 * 1000,
  x: 3 * 60 * 1000,
};
const MIN_GAP_MS_BY_PLATFORM: Record<FollowingFeedPlatform, number> = {
  xueqiu: 15 * 1000,
  weibo: 15 * 1000,
  x: 30 * 1000,
};
const FAILURE_COOLDOWN_MS = 30 * 1000;

const object = (value: unknown): Obj =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {};

function cachedPostsForPlatform(platform: FollowingFeedPlatform, raw: unknown): Post[] {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).slice(0, 100).flatMap((item) => {
    const row = object(item);
    const key =
      typeof row.feedKey === "string" && row.feedKey.startsWith(platform + ":")
        ? row.feedKey
        : `${platform}:${String(row.userId || row.handle || "feed")}`;
    const post = sanitizeFeedPost(row, key);
    if (!post || seen.has(post.id)) return [];
    seen.add(post.id);
    return [
      {
        ...post,
        platform,
        feedKey: key,
        feedName: String(row.feedName || post.authorName || ""),
        feedPlatform: platform,
      },
    ];
  });
}

function loginPrompt(platform: FollowingFeedPlatform): string {
  if (platform === "xueqiu") return "请先登录雪球后查看关注动态";
  if (platform === "weibo") return "请先登录微博后查看关注动态";
  return "请先登录 X 后查看关注动态";
}

function unavailablePrompt(platform: FollowingFeedPlatform): string {
  if (platform === "xueqiu") return "雪球关注动态暂不可用，请稍后重试";
  if (platform === "weibo") return "微博关注动态暂不可用，请稍后重试";
  return "X 关注动态暂不可用，请稍后重试";
}

export function createFollowingFeedService(deps: Dependencies) {
  const now = deps.now || Date.now;
  const snapshots = new Map<string, Cache>();
  const inFlight = new Map<string, Promise<FollowingFeedResponse>>();

  const readCache = async (key: string): Promise<Cache> => {
    const snap = snapshots.get(key);
    if (snap) return snap;
    try {
      return (await deps.readCache(key)) || {};
    } catch {
      return {};
    }
  };

  const writeCache = async (key: string, value: Cache) => {
    snapshots.set(key, value);
    try {
      await deps.writeCache(key, value);
    } catch {
      /* 缓存写入失败不阻断数据返回 */
    }
  };

  const clearPlatformCache = (platform: FollowingFeedPlatform) => {
    const prefix = `followingFeedCache:${platform}:`;
    for (const key of snapshots.keys()) {
      if (key.startsWith(prefix)) snapshots.delete(key);
    }
  };

  const fetchFeed = (input: unknown): Promise<FollowingFeedResponse> => {
    if (!validFollowingFeedParams(input)) {
      return Promise.resolve({
        ok: false,
        platform: "xueqiu",
        posts: [],
        updatedAt: 0,
        hasMore: false,
        error: "无效的动态流请求参数",
      });
    }
    const { platform, force = false, count } = input;
    const cursor = String(input.cursor || "").trim();
    const isFirstPage = !cursor;
    const cacheKey = `followingFeedCache:${platform}:${isFirstPage ? "first" : cursor}`;

    if (inFlight.has(cacheKey)) return inFlight.get(cacheKey)!;

    const run = (async (): Promise<FollowingFeedResponse> => {
      const time = now();
      const stored = isFirstPage ? await readCache(cacheKey) : {};
      const updatedAt =
        Number(stored.updatedAt) > 0 && Number(stored.updatedAt) <= time
          ? Number(stored.updatedAt)
          : 0;
      const previousPosts = updatedAt ? cachedPostsForPlatform(platform, stored.posts) : [];
      const minGapMs = MIN_GAP_MS_BY_PLATFORM[platform];
      const cacheMs = FEED_CACHE_MS_BY_PLATFORM[platform];
      const retryAt = Math.max(
        Number(stored.retryAt) || 0,
        (Number(stored.attemptedAt) || 0) + minGapMs,
      );

      // 平台风控冷却期间（platformPause）禁止手动强刷绕过，避免连续触发风控。
      if (isFirstPage && stored.failure && retryAt > time && (!force || stored.platformPause)) {
        return {
          ok: false,
          platform,
          posts: previousPosts,
          updatedAt,
          nextCursor: stored.nextCursor || "",
          hasMore: Boolean(stored.hasMore),
          stale: previousPosts.length > 0,
          cached: previousPosts.length > 0,
          needsLogin: stored.needsLogin === true,
          error: stored.needsLogin
            ? loginPrompt(platform)
            : stored.platformPause
              ? "平台暂时限制了请求，请稍后再试"
              : stored.error || unavailablePrompt(platform),
          retryAfterMs: retryAt - time,
        };
      }

      if (
        isFirstPage &&
        updatedAt &&
        previousPosts.length > 0 &&
        ((!force && time - updatedAt < cacheMs) || retryAt > time)
      ) {
        return {
          ok: true,
          platform,
          posts: previousPosts,
          updatedAt,
          nextCursor: stored.nextCursor || "",
          hasMore: stored.hasMore !== false && Boolean(stored.nextCursor),
          cached: true,
          ...(retryAt > time ? { retryAfterMs: retryAt - time } : {}),
        };
      }

      if (isFirstPage && retryAt > time && !stored.needsLogin) {
        return {
          ok: false,
          platform,
          posts: previousPosts,
          updatedAt,
          nextCursor: stored.nextCursor || "",
          hasMore: Boolean(stored.hasMore),
          stale: previousPosts.length > 0,
          error: "请求过于频繁，请稍后再试",
          retryAfterMs: retryAt - time,
        };
      }

      const attemptedAt = time;
      try {
        const result =
          platform === "xueqiu"
            ? await deps.fetchXueqiu(cursor, force, count)
            : platform === "weibo"
              ? await deps.fetchWeibo(cursor, force, count)
              : await deps.fetchX(cursor, force, count);
        const nextUpdatedAt = now();
        const nextCursor = String(result.nextCursor || "");
        const hasMore = Boolean(result.hasMore && nextCursor);
        if (isFirstPage) {
          await writeCache(cacheKey, {
            posts: result.posts,
            updatedAt: nextUpdatedAt,
            attemptedAt,
            nextCursor,
            hasMore,
          });
        }
        return {
          ok: true,
          platform,
          posts: result.posts,
          updatedAt: nextUpdatedAt,
          cursor,
          nextCursor,
          hasMore,
        };
      } catch (error) {
        const failure = error as {
          message?: string;
          needsLogin?: boolean;
          platformPause?: boolean;
          retryAfterMs?: number;
        };
        const needsLogin = failure.needsLogin === true;
        const platformPause = failure.platformPause === true;
        const retryAfterMs = needsLogin
          ? 2000
          : Math.max(FAILURE_COOLDOWN_MS, Number(failure.retryAfterMs) || 0);
        const message = needsLogin
          ? loginPrompt(platform)
          : platformPause
            ? "平台暂时限制了请求，请稍后再试"
            : String(failure.message || unavailablePrompt(platform)).slice(0, 120);
        if (isFirstPage) {
          await writeCache(cacheKey, {
            posts: previousPosts,
            updatedAt,
            attemptedAt,
            failure: true,
            needsLogin,
            platformPause,
            nextCursor: stored.nextCursor || "",
            hasMore: Boolean(stored.hasMore),
            error: message,
            retryAt: now() + retryAfterMs,
          });
        }
        return {
          ok: false,
          platform,
          posts: isFirstPage ? previousPosts : [],
          updatedAt: isFirstPage ? updatedAt : 0,
          cursor,
          nextCursor: isFirstPage ? stored.nextCursor || "" : "",
          hasMore: isFirstPage ? Boolean(stored.hasMore) : false,
          stale: isFirstPage && previousPosts.length > 0,
          cached: isFirstPage && previousPosts.length > 0,
          needsLogin,
          error: message,
          retryAfterMs,
        };
      }
    })().finally(() => {
      inFlight.delete(cacheKey);
    });

    inFlight.set(cacheKey, run);
    return run;
  };

  return { fetchFeed, clearPlatformCache };
}
