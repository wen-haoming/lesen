import { sanitizeFeedPost, type Post } from "./sanitize";

export const FOLLOWING_FEED_PLATFORMS = ["xueqiu", "x", "weibo"] as const;
export type FollowingFeedPlatform = (typeof FOLLOWING_FEED_PLATFORMS)[number];

export type FollowingFeedRequest = {
  type: "POPUP_FOLLOWING_FEED";
  platform: FollowingFeedPlatform;
  cursor?: string;
  force?: boolean;
  count?: number;
};

export type FollowingFeedResponse = {
  ok: boolean;
  platform: FollowingFeedPlatform;
  posts: Post[];
  updatedAt: number;
  cursor?: string;
  nextCursor?: string;
  hasMore: boolean;
  error?: string;
  needsLogin?: boolean;
  retryAfterMs?: number;
  stale?: boolean;
  cached?: boolean;
};

export type FollowingFeedParams = {
  platform: FollowingFeedPlatform;
  cursor?: string;
  force?: boolean;
  count?: number;
};

type Obj = Record<string, unknown>;

const object = (value: unknown): Obj =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {};

export function isFollowingFeedPlatform(value: unknown): value is FollowingFeedPlatform {
  return value === "xueqiu" || value === "x" || value === "weibo";
}

export type FollowingAuthorTimelineRequest = {
  type: "POPUP_FOLLOWING_AUTHOR_TIMELINE";
  platform: FollowingFeedPlatform;
  authorId: string;
  page?: number;
  cursor?: string;
  force?: boolean;
};

export type FollowingAuthorTimelineResponse = {
  ok: boolean;
  platform: FollowingFeedPlatform;
  authorId: string;
  posts: Post[];
  updatedAt: number;
  page: number;
  nextCursor?: string;
  hasMore: boolean;
  error?: string;
  needsLogin?: boolean;
  platformPause?: boolean;
  limited?: boolean;
  retryAfterMs?: number;
  cached?: boolean;
};

export type FollowingAuthorTimelineParams = {
  platform: FollowingFeedPlatform;
  authorId: string;
  page?: number;
  cursor?: string;
  force?: boolean;
};

export function validFollowingAuthorTimelineParams(
  value: unknown,
): value is FollowingAuthorTimelineParams {
  const input = object(value);
  if (!isFollowingFeedPlatform(input.platform)) return false;
  const authorId = typeof input.authorId === "string" ? input.authorId.trim() : "";
  const validId =
    input.platform === "x"
      ? /^[a-zA-Z0-9_]{1,15}$/.test(authorId)
      : /^\d{3,24}$/.test(authorId);
  if (!validId) return false;
  const validPage =
    input.page === undefined ||
    (typeof input.page === "number" &&
      Number.isInteger(input.page) &&
      input.page >= 1 &&
      input.page <= 50);
  const validCursor =
    input.cursor === undefined ||
    (typeof input.cursor === "string" &&
      input.cursor.length <= 200 &&
      !/[<>]|\p{Cc}/u.test(input.cursor));
  const validForce = input.force === undefined || typeof input.force === "boolean";
  return validPage && validCursor && validForce;
}

export function validFollowingFeedParams(value: unknown): value is FollowingFeedParams {
  const input = object(value);
  return (
    isFollowingFeedPlatform(input.platform) &&
    (input.cursor === undefined ||
      (typeof input.cursor === "string" &&
        input.cursor.length <= 200 &&
        !/[<>]|\p{Cc}/u.test(input.cursor))) &&
    (input.force === undefined || typeof input.force === "boolean") &&
    (input.count === undefined ||
      (typeof input.count === "number" &&
        Number.isInteger(input.count) &&
        input.count >= 5 &&
        input.count <= 40))
  );
}

export function computeFollowingPageSize(
  viewportHeight: number,
  density: "compact" | "comfortable" | "spacious" = "comfortable",
): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 16;
  const estimatedCardHeight = density === "compact" ? 115 : density === "spacious" ? 190 : 150;
  const target = Math.ceil((viewportHeight * 1.65) / estimatedCardHeight);
  return Math.max(10, Math.min(30, target));
}

function cleanText(value: unknown, maxLength: number, preserveNewlines = false): string {
  const text = String(value ?? "")
    .replace(/<img[^>]*\balt=["'](\[[^"']+\])["'][^>]*>/gi, "$1")
    .replace(/<\/?(?:p|div|li|blockquote|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
  if (preserveNewlines) {
    return text
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
      .replace(/[ \t\r]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, maxLength);
  }
  return text
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function normalizeXueqiuImageUrl(value: unknown): string {
  let raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";
  if (raw.startsWith("//")) raw = "https:" + raw;
  if (/^http:\/\//i.test(raw)) raw = "https://" + raw.slice(7);
  if (!/^https:\/\//i.test(raw)) return "";
  // 去掉雪球缩略图后缀（如 !thumb.jpg），尽量展示清晰原图。
  raw = raw.replace(/!thumb\.[a-z0-9]+$/i, "");
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return "";
    if (/\/face\/emoji_/i.test(url.pathname)) return "";
    return url.href.slice(0, 500);
  } catch {
    return "";
  }
}

function extractXueqiuMedia(raw: Obj): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (candidate: unknown) => {
    const normalized = normalizeXueqiuImageUrl(candidate);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    out.push(normalized);
  };
  if (Array.isArray(raw.pic)) {
    for (const item of raw.pic) push(item);
  } else if (typeof raw.pic === "string") {
    for (const item of raw.pic.split(",")) push(item);
  }
  const html = String(raw.text ?? raw.description ?? "");
  const imgRe = /<img[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = imgRe.exec(html)) !== null) {
    if (/\bemoji_/i.test(match[1]) || /\bface\//i.test(match[1])) continue;
    push(match[1]);
  }
  if (!out.length && typeof raw.firstImg === "string") push(raw.firstImg);
  return out.slice(0, 9);
}

function numberValue(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !/^\d+(?:\.\d+)?$/.test(value.trim())) return null;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function timestampValue(value: unknown): number {
  const raw =
    typeof value === "string" && !/^\d+(?:\.\d+)?$/.test(value) ? Date.parse(value) : Number(value);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
}

function safeXueqiuAvatar(value: unknown, domain?: unknown): string {
  let raw = typeof value === "string" ? value.trim().split(",")[0].trim() : "";
  if (!raw) return "";
  if (raw.startsWith("//")) raw = "https:" + raw;
  if (/^http:\/\//i.test(raw)) raw = "https://" + raw.slice(7);
  if (!/^https:\/\//i.test(raw)) {
    let host =
      typeof domain === "string" ? domain.trim().replace(/^http:\/\//i, "https://") : "";
    if (host.startsWith("//")) host = "https:" + host;
    try {
      const base = new URL(host);
      if (!/(^|\.)(?:imedao\.com|xueqiu\.com)$/i.test(base.hostname)) return "";
      raw = new URL(raw.replace(/^\/+/, ""), base.origin + "/").href;
    } catch {
      return "";
    }
  }
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && /(^|\.)(?:imedao\.com|xueqiu\.com)$/i.test(url.hostname)
      ? url.href.slice(0, 500)
      : "";
  } catch {
    return "";
  }
}

function pickXueqiuBody(raw: Obj, maxLength: number): string {
  // 雪球接口中 description 往往被截断（末尾带 ...），完整正文在 text 字段。
  const primary = cleanText(raw.text, maxLength, true);
  if (primary) return primary;
  return cleanText(raw.description ?? raw.content, maxLength, true);
}

function normalizeXueqiuQuote(raw: unknown) {
  const retweet = object(raw);
  if (!Object.keys(retweet).length) return null;
  const user = object(retweet.user ?? retweet.author);
  const text = pickXueqiuBody(retweet, 1200);
  const authorName = cleanText(user.screen_name ?? user.name, 60);
  if (!text && !authorName) return null;
  const uid = String(retweet.user_id ?? retweet.userId ?? user.id ?? "").trim();
  const id = String(retweet.id ?? retweet.status_id ?? "").trim();
  const mediaUrls = extractXueqiuMedia(retweet);
  return {
    authorName,
    text,
    url: /^\d+$/.test(uid) && /^\d+$/.test(id) ? `https://xueqiu.com/${uid}/${id}` : "",
    likeCount: numberValue(retweet.like_count ?? retweet.likeCount ?? retweet.fav_count) ?? 0,
    ...(mediaUrls.length ? { mediaUrls } : {}),
  };
}

export function normalizeXueqiuHomePost(value: unknown): Post | null {
  const raw = object(value);
  const user = object(raw.user ?? raw.author);
  const profile = object(user.user);
  const id = String(raw.id ?? raw.status_id ?? "").trim();
  const uid = String(raw.user_id ?? raw.userId ?? user.id ?? "").trim();
  if (!/^\d+$/.test(id) || !/^\d+$/.test(uid)) return null;
  const summary = pickXueqiuBody(raw, 2000);
  const pics = extractXueqiuMedia(raw);
  const retweet = raw.retweet_status ?? raw.retweeted_status ?? null;
  const hasRetweet = Boolean(retweet && typeof retweet === "object");
  const quoted = hasRetweet ? normalizeXueqiuQuote(retweet) : null;
  const authorName = cleanText(user.screen_name ?? user.name, 80);
  const normalized = {
    id,
    userId: uid,
    platform: "xueqiu" as const,
    authorName,
    authorAvatar: safeXueqiuAvatar(
      raw.authorAvatar ?? user.profile_image_url ?? user.avatar,
      user.photo_domain ?? profile.photo_domain ?? raw.photo_domain,
    ),
    title: cleanText(raw.title, 90) || summary.replace(/\n+/g, " ").slice(0, 90) || "无标题",
    summary,
    timestamp: timestampValue(raw.created_at) || Date.now(),
    timeText: cleanText(raw.timeBefore, 30),
    source: cleanText(raw.source, 30),
    url: `https://xueqiu.com/${uid}/${id}`,
    isRetweet: hasRetweet,
    likeCount: numberValue(raw.like_count ?? raw.likeCount ?? raw.fav_count) ?? 0,
    replyCount: numberValue(raw.reply_count ?? raw.replyCount) ?? 0,
    retweetCount: numberValue(raw.retweet_count ?? raw.retweetCount) ?? 0,
    quoted,
    quoteMissing: hasRetweet && !quoted,
    mediaUrls: pics,
  };
  const sanitized = sanitizeFeedPost(normalized, "xueqiu:" + uid);
  if (!sanitized) return null;
  return {
    ...sanitized,
    platform: "xueqiu",
    feedKey: "xueqiu:" + uid,
    feedName: authorName || sanitized.authorName,
    feedPlatform: "xueqiu",
  };
}

export function xueqiuHomeTimelineUrl(
  cursor?: string,
  count = 20,
): string {
  // 雪球首页关注流实际使用 www.xueqiu.com 且首页不能传 max_id=-1（会返回空数组）。
  const url = new URL("/v4/statuses/home_timeline.json", "https://www.xueqiu.com");
  const maxId = String(cursor || "").trim();
  const pageCount = Math.max(10, Math.min(30, Math.round(Number(count) || 20)));
  url.searchParams.set("source", "user");
  url.searchParams.set("count", String(pageCount));
  if (/^\d+$/.test(maxId)) url.searchParams.set("max_id", maxId);
  return url.href;
}

export function parseXueqiuHomeTimeline(
  payload: unknown,
  currentCursor?: string,
): { posts: Post[]; nextCursor: string; hasMore: boolean } {
  const root = object(payload);
  const code = String(root.error_code ?? root.code ?? "");
  const msg = String(root.error_description ?? root.error_msg ?? root.message ?? "");
  if (code === "400016" || /请先登录|需要登录|未登录|login required/i.test(msg)) {
    throw Object.assign(new Error("请先登录雪球后查看关注动态"), { needsLogin: true });
  }
  if (
    code === "300011" ||
    /RATE_LIMIT|too many requests|请求过于频繁|验证码|访问验证|安全验证|风控/i.test(msg)
  ) {
    throw Object.assign(new Error("平台暂时限制了请求，请稍后再试"), { platformPause: true });
  }
  const nested = object(root.data);
  const list = Array.isArray(root.home_timeline)
    ? root.home_timeline
    : Array.isArray(root.statuses)
      ? root.statuses
      : Array.isArray(root.list)
        ? root.list
        : Array.isArray(nested.statuses)
          ? nested.statuses
          : Array.isArray(nested.list)
            ? nested.list
            : [];
  const seen = new Set<string>();
  const posts: Post[] = [];
  let minId: bigint | null = null;
  for (const item of list.slice(0, 100)) {
    const post = normalizeXueqiuHomePost(item);
    if (!post || seen.has(post.id)) continue;
    seen.add(post.id);
    posts.push(post);
    if (/^\d+$/.test(post.id)) {
      const idVal = BigInt(post.id);
      if (minId === null || idVal < minId) minId = idVal;
    }
  }
  // 仅使用 next_max_id 向下翻页；不要回退到 next_id（雪球的 next_id 是最新帖 ID，误用会导致重复翻第一页）。
  const rawNext = String(root.next_max_id ?? nested.next_max_id ?? "").trim();
  let nextCursor = /^\d+$/.test(rawNext) && rawNext !== "0" ? rawNext : "";
  if (!nextCursor && minId !== null && minId > 1n) {
    nextCursor = String(minId - 1n);
  }
  if (currentCursor && nextCursor === currentCursor) nextCursor = "";
  const hasMore = Boolean(posts.length >= 5 && nextCursor);
  return { posts, nextCursor, hasMore };
}

export function xueqiuUserTimelineUrl(uid: string, page = 1, count = 10): string {
  const url = new URL("/statuses/user_timeline.json", "https://www.xueqiu.com");
  const pageNo = Math.max(1, Math.min(50, Math.round(Number(page) || 1)));
  const pageCount = Math.max(10, Math.min(20, Math.round(Number(count) || 10)));
  url.searchParams.set("user_id", String(uid).trim());
  url.searchParams.set("page", String(pageNo));
  url.searchParams.set("count", String(pageCount));
  return url.href;
}

export function parseXueqiuUserTimeline(
  payload: unknown,
  expectedUid: string,
  page = 1,
): { posts: Post[]; hasMore: boolean } {
  const root = object(payload);
  const code = String(root.error_code ?? root.code ?? "");
  const msg = String(root.error_description ?? root.error_msg ?? root.message ?? "");
  if (code === "400016" || /请先登录|需要登录|未登录|login required/i.test(msg)) {
    throw Object.assign(new Error("请先登录雪球后查看作者动态"), { needsLogin: true });
  }
  if (
    code === "300011" ||
    /RATE_LIMIT|too many requests|请求过于频繁|验证码|访问验证|安全验证|风控/i.test(msg)
  ) {
    throw Object.assign(new Error("平台暂时限制了请求，请稍后再试"), { platformPause: true });
  }
  const nested = object(root.data);
  const list = Array.isArray(root.statuses)
    ? root.statuses
    : Array.isArray(root.list)
      ? root.list
      : Array.isArray(nested.statuses)
        ? nested.statuses
        : Array.isArray(nested.list)
          ? nested.list
          : [];
  const seen = new Set<string>();
  const posts: Post[] = [];
  for (const item of list.slice(0, 100)) {
    const post = normalizeXueqiuHomePost(item);
    if (!post || post.userId !== expectedUid || seen.has(post.id)) continue;
    seen.add(post.id);
    posts.push(post);
  }
  const maxPage = Number(root.maxPage ?? nested.maxPage ?? 0);
  const hasMore =
    Number.isFinite(maxPage) && maxPage > 0 ? page < maxPage && list.length > 0 : list.length >= 10;
  return { posts, hasMore };
}

export function weiboFriendsTimelineUrl(cursor?: string, count = 20): string {
  const url = new URL("/ajax/feed/friendstimeline", "https://weibo.com");
  const pageCount = Math.max(10, Math.min(30, Math.round(Number(count) || 20)));
  url.searchParams.set("list_id", "0");
  url.searchParams.set("refresh", "4");
  url.searchParams.set("count", String(pageCount));
  const maxId = String(cursor || "").trim();
  if (/^\d+$/.test(maxId)) url.searchParams.set("max_id", maxId);
  else url.searchParams.set("since_id", "0");
  return url.href;
}

export function weiboMobileFriendsUrl(cursor?: string): string {
  const url = new URL("/feed/friends", "https://m.weibo.cn");
  const maxId = String(cursor || "").trim();
  if (/^\d+$/.test(maxId)) url.searchParams.set("max_id", maxId);
  return url.href;
}

export function parseWeiboFriendsTimeline(
  payload: unknown,
  normalizePost: (raw: unknown) => Post | null,
  currentCursor?: string,
): { posts: Post[]; nextCursor: string; hasMore: boolean } {
  const root = object(payload);
  if (Number(root.ok) === -100) {
    throw Object.assign(new Error("请先登录微博后查看关注动态"), { needsLogin: true });
  }
  const nested = object(root.data);
  const rawList = Array.isArray(root.statuses)
    ? root.statuses
    : Array.isArray(nested.statuses)
      ? nested.statuses
      : Array.isArray(nested.list)
        ? nested.list
        : Array.isArray(root.list)
          ? root.list
          : [];
  const seen = new Set<string>();
  const posts: Post[] = [];
  for (const raw of rawList.slice(0, 100)) {
    const normalized = normalizePost(raw);
    if (!normalized) continue;
    const key = "weibo:" + (normalized.userId || "feed");
    const sanitized = sanitizeFeedPost(normalized, key);
    if (!sanitized || seen.has(sanitized.id)) continue;
    seen.add(sanitized.id);
    posts.push({
      ...sanitized,
      platform: "weibo",
      feedKey: key,
      feedName: sanitized.authorName || "微博用户",
      feedPlatform: "weibo",
    });
  }
  const rawMax = String(
    root.max_id_str ?? root.max_id ?? nested.max_id_str ?? nested.max_id ?? "",
  ).trim();
  let nextCursor = /^\d+$/.test(rawMax) && rawMax !== "0" ? rawMax : "";
  if (currentCursor && nextCursor === currentCursor) nextCursor = "";
  const hasMore = Boolean(posts.length >= 5 && nextCursor);
  return { posts, nextCursor, hasMore };
}

export function normalizeXFollowingPosts(raw: unknown): Post[] {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).slice(0, 100).flatMap((item) => {
    const row = object(item);
    const id = String(row.id || "").trim();
    const handle = String(row.handle || "").trim();
    if (!/^\d+$/.test(id) || !/^[a-zA-Z0-9_]{1,15}$/.test(handle)) return [];
    const key = "x:" + handle.toLowerCase();
    const post = sanitizeFeedPost(row, key);
    if (!post || seen.has(post.id)) return [];
    seen.add(post.id);
    return [
      {
        ...post,
        platform: "x" as const,
        handle: handle.toLowerCase(),
        feedKey: key,
        feedName: post.authorName || "@" + handle,
        feedPlatform: "x" as const,
      },
    ];
  });
}

export type ActiveFollowingAuthor = {
  key: string;
  id: string;
  platform: FollowingFeedPlatform;
  name: string;
  avatar: string;
  latestAt: number;
  postCount: number;
};

export function authorIdentityFromPost(
  post: Post,
  platform: FollowingFeedPlatform,
): { key: string; id: string } | null {
  const prefix = `${platform}:`;
  const fromFeedKey =
    typeof post.feedKey === "string" && post.feedKey.startsWith(prefix)
      ? post.feedKey.slice(prefix.length).trim()
      : "";
  if (platform === "x") {
    const handle = String(post.handle || fromFeedKey || post.userId || "")
      .replace(/^@/, "")
      .trim()
      .toLowerCase();
    if (!/^[a-z0-9_]{1,15}$/.test(handle)) return null;
    return { key: `x:${handle}`, id: handle };
  }
  const uid = String(post.userId || fromFeedKey || "").trim();
  if (!/^\d+$/.test(uid)) return null;
  return { key: `${platform}:${uid}`, id: uid };
}

export function extractActiveFollowingAuthors(
  posts: Post[],
  platform: FollowingFeedPlatform,
  maxCount = 24,
): ActiveFollowingAuthor[] {
  const map = new Map<string, ActiveFollowingAuthor>();
  for (const post of posts) {
    const identity = authorIdentityFromPost(post, platform);
    if (!identity) continue;
    const timestamp = Number(post.timestamp) || 0;
    const name = String(post.authorName || post.feedName || identity.id).trim() || identity.id;
    const avatar = String(post.authorAvatar || "").trim();
    const existing = map.get(identity.key);
    if (existing) {
      existing.postCount += 1;
      if (timestamp > existing.latestAt) existing.latestAt = timestamp;
      if (!existing.avatar && avatar) existing.avatar = avatar;
      if ((!existing.name || existing.name === identity.id) && name) existing.name = name;
    } else {
      map.set(identity.key, {
        key: identity.key,
        id: identity.id,
        platform,
        name,
        avatar,
        latestAt: timestamp,
        postCount: 1,
      });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.latestAt - a.latestAt || b.postCount - a.postCount)
    .slice(0, Math.max(1, maxCount));
}

export function filterPostsByAuthor(
  posts: Post[],
  platform: FollowingFeedPlatform,
  authorKey: string,
): Post[] {
  if (!authorKey) return posts;
  return posts.filter((post) => authorIdentityFromPost(post, platform)?.key === authorKey);
}

export function sourceInputForActiveAuthor(author: ActiveFollowingAuthor): string {
  if (author.platform === "x") return `@${author.id}`;
  if (author.platform === "weibo") return `weibo:${author.id}`;
  return `https://xueqiu.com/u/${author.id}`;
}
