import {
  FEED_ALL,
  fallbackPickerTab,
  fallbackSelectedFeedKey,
  isSupportedPlatform,
  migrateKeyedStore,
  parseFeedKey,
  sanitizeHomeOrder,
  type FeedSource,
  type Platform,
} from "@/lib/config";
import { isPackagedAssetPath, pickAvatarSrc } from "@/lib/avatar-url";
import type { DemoMode } from "@/lib/preview-mock";
import type { PlatformSessions } from "@/lib/platform-session";
import {
  normalizeAppearance,
  type ColorScheme,
  type ReadingFont,
  type ReadingSize,
  type ThemeStyle,
} from "@/lib/appearance";
import type { NotifyForm } from "@/lib/notify-logic";
import {
  ackRecordChanged,
  baselineTimelineAck,
  mergeTimelineAck,
  normalizeTimelineFresh,
} from "@/lib/source-update";
import { ANALYTICS_BUILD_ENABLED } from "@/lib/analytics-config";

export type DisplayDensity = "compact" | "comfortable" | "spacious";

export type HomeHiddenMedia = {
  key: string;
  url: string;
  feedKey: string;
  postId: string;
  authorName: string;
  platform: string;
  context: "post" | "quote";
  postText: string;
};

export type Settings = {
  sort: "asc" | "desc";
  query: string;
  translateX: boolean;
  notify: boolean;
  /** 自动拉取间隔（分钟）。0 为关闭。缺省按 10 分钟。 */
  refreshMinutes?: number;
  /** system = 系统通知；quiet = 只更新列表不弹窗 */
  notifyForm?: NotifyForm;
  /** 工具栏图标打开的形态：弹窗或侧栏，只保留一种 */
  surface?: "popup" | "sidebar";
  /** 配色风格：砚灰 / 宣纸 / 水墨 / 青竹 / 雾蓝 / 暖沙 */
  themeStyle?: ThemeStyle;
  /** 明暗：浅色 / 深色 / 跟随系统 */
  colorScheme?: ColorScheme;
  /** 阅读字体：系统 / 黑体 / 宋体 / 楷体 / 圆体 / 霞鹜文楷 */
  readingFont?: ReadingFont;
  /** 整体尺寸：小 / 标准 / 大 / 特大 */
  readingSize?: ReadingSize;
  popupHeight: number | "fill";
  density: DisplayDensity;
  analyticsConsent?: boolean;
  homeOrder?: Platform[];
  homeColumnWidths?: Partial<Record<Platform, number>>;
  homeHiddenMedia?: HomeHiddenMedia[];
};

export type AccountStatus = "checking" | "logged-in" | "logged-out" | "unknown" | "timeout";

export type ReaderState = {
  status: AccountStatus;
  account: { id?: string; name?: string } | null;
  session: Record<string, unknown> | null;
  platformSessions: PlatformSessions;
  following: Array<{ id: string; name: string; avatar?: string }>;
  sources: FeedSource[];
  timelines: Record<string, unknown[]>;
  timelineSync: Record<string, number>;
  /** 各源上次刷新到的最新帖时间。比它更新的帖子才亮头像红点。 */
  timelineAck: Record<string, number>;
  /** 相对本地时间线缓存，这次更新新出现的帖子 id。 */
  timelineFresh: Record<string, string[]>;
  timelineError: Record<string, { error?: string; at?: number }>;
  timelinePaging: Record<string, { page: number; done: boolean; cursor?: string }>;
  selectedUserId: string;
  selectedFeedKey: string;
  settings: Settings;
  diagnostics: Record<string, unknown> | null;
  pageError: string;
  refreshing: boolean;
  loadingMore: boolean;
  notice: string;
  previewMode: boolean;
  previewBanner: string;
  demoMode: DemoMode;
  openAddDialog: boolean;
  addPickerTab: "x" | "xueqiu" | "weibo";
};

export type RefreshOptions = { maxAgeMs?: number; feedKey?: string; feedKeys?: string[] };

export type PickerCandidate = {
  id: string;
  name?: string;
  avatar?: string;
  followers?: number;
};

export const DEFAULT_SETTINGS: Settings = {
  sort: "desc",
  query: "",
  translateX: true,
  notify: true,
  surface: "sidebar",
  themeStyle: "graphite",
  colorScheme: "light",
  readingFont: "system",
  readingSize: "md",
  popupHeight: 600,
  density: "comfortable",
  analyticsConsent: true,
};

export const initialState = (): ReaderState => ({
  status: "checking",
  account: null,
  session: null,
  platformSessions: {
    xueqiu: "checking",
    x: "checking",
    weibo: "checking",
  },
  following: [],
  sources: [],
  timelines: {},
  timelineSync: {},
  timelineAck: {},
  timelineFresh: {},
  timelineError: {},
  timelinePaging: {},
  selectedUserId: "",
  selectedFeedKey: FEED_ALL,
  settings: { ...DEFAULT_SETTINGS },
  diagnostics: null,
  pageError: "",
  refreshing: false,
  loadingMore: false,
  notice: "",
  previewMode: false,
  previewBanner: "",
  demoMode: "timeline",
  openAddDialog: false,
  addPickerTab: "x",
});

export function resolveAvatar(source: FeedSource, following: ReaderState["following"]): string {
  let avatar = String(source.avatar || "").trim();
  const platform = source.platform || "xueqiu";
  // 雪球：无头像或非包内相对路径时，可回落到 following 缓存
  if (
    platform === "xueqiu" &&
    (!avatar || (!/^https?:\/\//i.test(avatar) && !isPackagedAssetPath(avatar)))
  ) {
    const hit = following.find((p) => String(p.id) === String(source.id));
    if (hit?.avatar) avatar = String(hit.avatar).trim();
  }
  // 统一走 normalizeAvatarCandidates：fixture 保本地，雪球相对路径走 xavatar
  return pickAvatarSrc(avatar, platform).slice(0, 500);
}

export function asPickerCandidates(value: unknown): PickerCandidate[] {
  if (!Array.isArray(value)) return [];
  const out: PickerCandidate[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = String(rec.id || "").trim();
    if (!id) continue;
    const next: PickerCandidate = { id };
    if (typeof rec.name === "string" && rec.name) next.name = rec.name;
    if (typeof rec.avatar === "string" && rec.avatar) next.avatar = rec.avatar;
    if (typeof rec.followers === "number") next.followers = rec.followers;
    out.push(next);
  }
  return out;
}

export function mergeLoadedReaderState(
  prev: ReaderState,
  data: Record<string, unknown>,
): { nextState: ReaderState; ackToPersist: Record<string, number> | null } {
  const incomingTimelines = migrateKeyedStore(data.timelines) as Record<string, unknown[]>;
  const timelineSync = migrateKeyedStore(data.timelineSync) as Record<string, number>;
  const timelines: Record<string, unknown[]> = { ...prev.timelines };
  for (const [key, value] of Object.entries(incomingTimelines)) {
    const nextList = Array.isArray(value) ? value : [];
    const prevList = Array.isArray(prev.timelines[key]) ? prev.timelines[key] : [];
    const prevAt = Number(prev.timelineSync?.[key] || 0);
    const nextAt = Number(timelineSync[key] || 0);
    if (nextList.length === 0 && prevList.length > 0 && nextAt <= prevAt) continue;
    timelines[key] = nextList;
  }
  const timelineError = migrateKeyedStore(data.timelineError) as ReaderState["timelineError"];
  const timelinePaging = migrateKeyedStore(data.timelinePaging) as ReaderState["timelinePaging"];
  const rawSettings = {
    ...DEFAULT_SETTINGS,
    ...(data.settings as Settings),
    analyticsConsent: ANALYTICS_BUILD_ENABLED ? data.analyticsConsent !== false : false,
  };
  const appearance = normalizeAppearance(rawSettings);
  const settings: Settings = {
    ...rawSettings,
    themeStyle: appearance.themeStyle,
    colorScheme: appearance.colorScheme,
    readingFont: appearance.readingFont,
    readingSize: appearance.readingSize,
  };
  let selectedFeedKey = String(data.selectedFeedKey || prev.selectedFeedKey || "");
  const selectedUserId = String(data.selectedUserId || prev.selectedUserId || "");
  if (!selectedFeedKey) {
    selectedFeedKey = selectedUserId
      ? /^\d+$/.test(selectedUserId)
        ? "xueqiu:" + selectedUserId
        : selectedUserId
      : FEED_ALL;
  }
  const sources = Array.isArray(data.sources)
    ? (data.sources as FeedSource[]).filter((s) => s && s.id && isSupportedPlatform(s.platform))
    : prev.sources.filter((s) => s && s.id && isSupportedPlatform(s.platform));
  const following = Array.isArray(data.following)
    ? (data.following as ReaderState["following"]).filter(
        (p) => p && /^\d+$/.test(String(p.id || "")) && p.name,
      )
    : prev.following;
  const storedAck = migrateKeyedStore(data.timelineAck) as Record<string, number>;
  const mergedAck = mergeTimelineAck(storedAck, prev.timelineAck);
  const baselined = baselineTimelineAck(timelines, timelineSync, mergedAck);
  const timelineAck = baselined || mergedAck;
  const timelineFresh = normalizeTimelineFresh(migrateKeyedStore(data.timelineFresh));
  const ackToPersist = ackRecordChanged(timelineAck, storedAck) ? timelineAck : null;

  const keepSupportedMap = <T,>(record: Record<string, T>): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [k, v] of Object.entries(record)) {
      if (isSupportedPlatform(parseFeedKey(k).platform)) out[k] = v;
    }
    return out;
  };
  const sanitizedSettings: Settings = {
    ...settings,
    ...(settings.homeOrder ? { homeOrder: sanitizeHomeOrder(settings.homeOrder) } : {}),
  };
  const nextSelected = fallbackSelectedFeedKey(
    selectedFeedKey,
    sources.map((source) => String(source.platform) + ":" + String(source.id)),
  );
  return {
    ackToPersist,
    nextState: {
      ...prev,
      timelines: keepSupportedMap(timelines),
      timelineSync: keepSupportedMap(timelineSync),
      timelineAck: keepSupportedMap(timelineAck),
      timelineFresh: normalizeTimelineFresh(keepSupportedMap(timelineFresh)),
      timelineError: keepSupportedMap(timelineError),
      timelinePaging: keepSupportedMap(timelinePaging),
      settings: sanitizedSettings,
      selectedFeedKey: nextSelected,
      selectedUserId,
      sources,
      following: following.length ? following : prev.following,
      account: (data.account as ReaderState["account"]) || prev.account,
      addPickerTab: fallbackPickerTab(prev.addPickerTab),
    },
  };
}
