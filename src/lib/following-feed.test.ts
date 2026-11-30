import { describe, expect, it, vi } from "vitest";
import {
  computeFollowingPageSize,
  normalizeXFollowingPosts,
  parseWeiboFriendsTimeline,
  parseXueqiuHomeTimeline,
  parseXueqiuUserTimeline,
  validFollowingAuthorTimelineParams,
  validFollowingFeedParams,
  weiboFriendsTimelineUrl,
  xueqiuHomeTimelineUrl,
  xueqiuUserTimelineUrl,
} from "./following-feed";
import { createFollowingFeedService } from "./following-feed-service";
import { createFollowingFeedClient } from "./following-feed-state";

describe("following-feed", () => {
  it("validates params and builds pagination URLs", () => {
    expect(validFollowingFeedParams({ platform: "xueqiu" })).toBe(true);
    expect(validFollowingFeedParams({ platform: "x", cursor: "c1", force: true })).toBe(true);
    expect(validFollowingFeedParams({ platform: "weibo", cursor: "501" })).toBe(true);
    expect(validFollowingFeedParams({ platform: "bad" })).toBe(false);

    const xqFirstUrl = new URL(xueqiuHomeTimelineUrl());
    expect(xqFirstUrl.origin).toBe("https://www.xueqiu.com");
    expect(xqFirstUrl.pathname).toBe("/v4/statuses/home_timeline.json");
    expect(xqFirstUrl.searchParams.get("source")).toBe("user");
    expect(xqFirstUrl.searchParams.get("max_id")).toBeNull();
    expect(xqFirstUrl.searchParams.get("since_id")).toBeNull();
    expect(xqFirstUrl.searchParams.get("count")).toBe("20");

    const xqUrl = new URL(xueqiuHomeTimelineUrl("312345"));
    expect(xqUrl.origin).toBe("https://www.xueqiu.com");
    expect(xqUrl.pathname).toBe("/v4/statuses/home_timeline.json");
    expect(xqUrl.searchParams.get("source")).toBe("user");
    expect(xqUrl.searchParams.get("max_id")).toBe("312345");

    const wbUrl = new URL(weiboFriendsTimelineUrl("501234"));
    expect(wbUrl.pathname).toBe("/ajax/feed/friendstimeline");
    expect(wbUrl.searchParams.get("max_id")).toBe("501234");
  });

  it("parses multi-author Xueqiu home timeline and handles login errors", () => {
    const parsed = parseXueqiuHomeTimeline({
      next_max_id: "300001",
      home_timeline: [
        { id: "300010", user_id: "10001", user: { screen_name: "甲" }, description: "内容1", created_at: 1730000000000 },
        { id: "300009", user_id: "10002", user: { screen_name: "乙" }, description: "内容2", created_at: 1729999900000 },
        { id: "300008", user_id: "10003", user: { screen_name: "丙" }, description: "内容3", created_at: 1729999800000 },
        { id: "300007", user_id: "10004", user: { screen_name: "丁" }, description: "内容4", created_at: 1729999700000 },
        { id: "300006", user_id: "10005", user: { screen_name: "戊" }, description: "内容5", created_at: 1729999600000 },
      ],
    });
    expect(parsed.posts).toHaveLength(5);
    expect(parsed.posts[0].feedKey).toBe("xueqiu:10001");
    expect(parsed.nextCursor).toBe("300001");
    expect(parsed.hasMore).toBe(true);

    expect(() => parseXueqiuHomeTimeline({ error_code: 400016 })).toThrow(/登录雪球/);
    expect(() => parseWeiboFriendsTimeline({ ok: -100 }, () => null)).toThrow(/登录微博/);
  });

  it("normalizes X following posts and caches service responses", async () => {
    const xPosts = normalizeXFollowingPosts([
      {
        id: "189000000001",
        handle: "OpenAI",
        authorName: "OpenAI",
        authorAvatar: "",
        summary: "Hello",
        timestamp: 1730000000000,
        mediaUrls: [],
      },
    ]);
    expect(xPosts).toHaveLength(1);
    expect(xPosts[0].feedKey).toBe("x:openai");

    const xqPosts = parseXueqiuHomeTimeline({
      home_timeline: [
        { id: "300010", user_id: "10001", user: { screen_name: "甲" }, description: "雪球动态", created_at: 1730000000000 },
      ],
    }).posts;

    let clock = 1_000_000;
    const store = new Map<string, any>();
    const fetchXueqiu = vi.fn().mockResolvedValue({
      posts: xqPosts,
      nextCursor: "c1",
      hasMore: true,
    });
    const service = createFollowingFeedService({
      fetchXueqiu,
      fetchWeibo: vi.fn(),
      fetchX: vi.fn(),
      readCache: async (k) => store.get(k),
      writeCache: async (k, v) => {
        store.set(k, v);
      },
      now: () => clock,
    });
    const first = await service.fetchFeed({ platform: "xueqiu" });
    expect(first.ok).toBe(true);
    clock += 5000;
    const second = await service.fetchFeed({ platform: "xueqiu" });
    expect(second.cached).toBe(true);
    expect(fetchXueqiu).toHaveBeenCalledTimes(1);
  });

  it("merges paginated posts in frontend state client", async () => {
    const sender = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        platform: "weibo",
        posts: [{ id: "1", authorName: "A", summary: "one", timestamp: 2000 }],
        updatedAt: 2000,
        nextCursor: "c1",
        hasMore: true,
      })
      .mockResolvedValueOnce({
        ok: true,
        platform: "weibo",
        posts: [
          { id: "1", authorName: "A", summary: "one", timestamp: 2000 },
          { id: "2", authorName: "B", summary: "two", timestamp: 1000 },
        ],
        updatedAt: 3000,
        nextCursor: "c2",
        hasMore: true,
      });
    const client = createFollowingFeedClient(sender as any);
    await client.load("weibo", { active: true });
    await client.load("weibo", { active: true, more: true });
    expect(client.getSnapshot().weibo.posts.map((p) => p.id)).toEqual(["1", "2"]);
    expect(client.getSnapshot().weibo.cursor).toBe("c2");
  });

  it("scales page size from viewport height and density and validates count param", () => {
    expect(computeFollowingPageSize(600, "comfortable")).toBe(10);
    expect(computeFollowingPageSize(1200, "comfortable")).toBe(14);
    expect(computeFollowingPageSize(1400, "compact")).toBe(21);
    expect(computeFollowingPageSize(4000, "compact")).toBe(30);
    expect(computeFollowingPageSize(0, "comfortable")).toBe(16);

    expect(validFollowingFeedParams({ platform: "x", count: 16 })).toBe(true);
    expect(validFollowingFeedParams({ platform: "x", count: 3 })).toBe(false);
    expect(validFollowingFeedParams({ platform: "x", count: 100 })).toBe(false);

    const xqSized = new URL(xueqiuHomeTimelineUrl("", 24));
    expect(xqSized.searchParams.get("count")).toBe("24");
    const wbSized = new URL(weiboFriendsTimelineUrl("", 26));
    expect(wbSized.searchParams.get("count")).toBe("26");
  });

  it("does not allow force refresh to bypass an active platformPause cooldown", async () => {
    let clock = 1_000_000;
    const store = new Map<string, any>();
    const fetchX = vi.fn().mockRejectedValue(
      Object.assign(new Error("平台暂时限制了请求，请稍后再试"), {
        platformPause: true,
        retryAfterMs: 120_000,
      }),
    );
    const service = createFollowingFeedService({
      fetchXueqiu: vi.fn(),
      fetchWeibo: vi.fn(),
      fetchX,
      readCache: async (k) => store.get(k),
      writeCache: async (k, v) => {
        store.set(k, v);
      },
      now: () => clock,
    });
    const first = await service.fetchFeed({ platform: "x", force: true });
    expect(first.ok).toBe(false);
    clock += 10_000;
    const second = await service.fetchFeed({ platform: "x", force: true });
    expect(second.ok).toBe(false);
    expect(fetchX).toHaveBeenCalledTimes(1);
  });

  it("validates author timeline params and parses Xueqiu user timeline", () => {
    expect(validFollowingAuthorTimelineParams({ platform: "xueqiu", authorId: "1247347556", page: 2 })).toBe(true);
    expect(validFollowingAuthorTimelineParams({ platform: "x", authorId: "OpenAI", cursor: "abc" })).toBe(true);
    expect(validFollowingAuthorTimelineParams({ platform: "xueqiu", authorId: "not-a-uid" })).toBe(false);

    const url = new URL(xueqiuUserTimelineUrl("1247347556", 2, 10));
    expect(url.origin).toBe("https://www.xueqiu.com");
    expect(url.pathname).toBe("/statuses/user_timeline.json");
    expect(url.searchParams.get("user_id")).toBe("1247347556");
    expect(url.searchParams.get("page")).toBe("2");

    const parsed = parseXueqiuUserTimeline(
      {
        maxPage: 5,
        statuses: [
          { id: "401", user_id: "1247347556", user: { screen_name: "大道无形我有型" }, description: "帖子1", created_at: 1730000000000, fav_count: 12 },
          { id: "402", user_id: "9999999999", user: { screen_name: "其他人" }, description: "应被过滤", created_at: 1729999900000 },
        ],
      },
      "1247347556",
      2,
    );
    expect(parsed.posts).toHaveLength(1);
    expect(parsed.posts[0].id).toBe("401");
    expect(parsed.posts[0].likeCount).toBe(12);
    expect(parsed.hasMore).toBe(true);
  });
});
