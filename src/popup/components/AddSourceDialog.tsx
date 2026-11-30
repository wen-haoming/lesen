import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronRight, RefreshCw, Search, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fallbackPickerTab, feedKey, type FeedSource } from "@/lib/config";
import { shortCount } from "@/lib/format";
import {
  buildDefaultXPickerList,
  filterXSuggestions,
  mergeXSearchResults,
  type XSuggestion,
} from "@/lib/x-suggestions";
import type { PlatformSessions } from "@/lib/platform-session";
import { peekSourceInput } from "@/lib/source-input";
import { cn } from "@/lib/utils";
import { Avatar } from "./Avatar";
import { PlatformLogo } from "./PlatformLogo";

type Candidate = {
  id: string;
  name?: string;
  avatar?: string;
  followers?: number;
  verified?: boolean;
};

/** 添加来源面板支持的平台；App 拼输入时需要同一份枚举 */
export type PickerPlatform = "xueqiu" | "x" | "weibo";
const PICKER_PLATFORMS = ["xueqiu", "weibo", "x"] as const satisfies readonly PickerPlatform[];
type PendingPick = Candidate & { platform: PickerPlatform };

function platformLabel(platform: PickerPlatform): string {
  if (platform === "x") return "X";
  if (platform === "weibo") return "微博";
  return "雪球";
}

export type AddSourcePanelProps = {
  active: boolean;
  sources: FeedSource[];
  following: Array<{ id: string; name: string; avatar?: string }>;
  status: string;
  platformSessions: PlatformSessions;
  initialTab?: PickerPlatform;
  variant?: "dialog" | "page";
  className?: string;
  onAdopt: (candidate: {
    platform: PickerPlatform;
    id: string;
    name?: string;
    avatar?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onSelectSubscribed: (feedKey: string) => void;
  /** 取消订阅：从信息源里移除该用户 */
  onRemoveSubscribed: (feedKey: string) => Promise<void> | void;
  onSearchX: (query: string) => Promise<{ ok: boolean; users: Candidate[]; error?: string }>;
  onSearchUsers: (
    platform: "xueqiu" | "weibo",
    query: string,
  ) => Promise<{ ok: boolean; users: Candidate[]; error?: string }>;
  onLoadXFollowing: (force?: boolean) => Promise<{ ok: boolean; users: Candidate[]; reason?: string }>;
  onLoadWeiboFollowing: (force?: boolean) => Promise<{ ok: boolean; users: Candidate[]; reason?: string }>;
  onLoginXueqiu: () => void;
  onLoginX: () => void;
  onLoginWeibo: () => void;
  onRetry: () => void;
  onRefreshPlatform?: (platform: PickerPlatform) => void;
  onImportSubscriptions?: (
    file: File,
  ) => Promise<{ ok: boolean; added: number; total: number; error?: string }>;
  onDismiss?: () => void;
};

function dedupeCandidates<T extends Candidate>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = String(item.id || "").trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function sessionHint(status: string): string {
  if (status === "checking") return "检测登录中…";
  if (status === "logged-in") return "已登录";
  if (status === "logged-out") return "未登录";
  if (status === "error") return "检测失败";
  return "免登录可用";
}

function FollowingList({
  search,
  onSearchChange,
  onSearchSubmit,
  placeholder,
  searchLabel,
  listLabel,
  searchDisabled,
  searching,
  headerSlot,
  listClassName,
  children,
}: {
  search: string;
  onSearchChange: (value: string) => void;
  onSearchSubmit?: () => void;
  placeholder: string;
  searchLabel: string;
  listLabel: string;
  searchDisabled?: boolean;
  searching?: boolean;
  headerSlot?: ReactNode;
  listClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="relative shrink-0">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={search}
          placeholder={placeholder}
          aria-label={searchLabel}
          spellCheck={false}
          autoComplete="off"
          disabled={searchDisabled}
          className="pl-8 pr-16"
          onChange={(event) => onSearchChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onSearchSubmit?.();
            }
          }}
        />
        {searching ? (
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10.5px] text-muted-foreground">
            搜索中…
          </span>
        ) : null}
      </div>
      {headerSlot}
      <div
        role="listbox"
        aria-label={listLabel}
        aria-multiselectable="true"
        className={cn(
          "reader-scrollbar min-h-0 flex-1 overflow-y-auto rounded-[10px] border border-border bg-surface py-1",
          listClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}

function StateEmpty({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <Empty className="gap-2 border-0 px-3 py-6 md:p-6">
      <EmptyHeader className="gap-2">
        <EmptyTitle className="text-xs font-semibold">{title}</EmptyTitle>
        {description ? (
          <EmptyDescription className="text-[11px] leading-[1.6]">{description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      {children ? <EmptyContent className="gap-2">{children}</EmptyContent> : null}
    </Empty>
  );
}

export function AddSourcePanel({
  active,
  sources,
  following,
  status,
  platformSessions,
  initialTab = "x",
  variant = "dialog",
  className,
  onAdopt,
  onSelectSubscribed,
  onRemoveSubscribed,
  onSearchX,
  onSearchUsers,
  onLoadXFollowing,
  onLoadWeiboFollowing,
  onLoginXueqiu,
  onLoginX,
  onLoginWeibo,
  onRetry,
  onRefreshPlatform,
  onImportSubscriptions,
  onDismiss,
}: AddSourcePanelProps) {
  const [tab, setTab] = useState<PickerPlatform>(fallbackPickerTab(initialTab));
  const [search, setSearch] = useState("");
  const [searchNonce, setSearchNonce] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [remoteUsers, setRemoteUsers] = useState<Candidate[]>([]);
  const [remotePlatform, setRemotePlatform] = useState<PickerPlatform | "">("");
  const [xFollowing, setXFollowing] = useState<Candidate[]>([]);
  const [xFollowState, setXFollowState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [xFollowReason, setXFollowReason] = useState("");
  const [xFollowReload, setXFollowReload] = useState(0);
  const [weiboFollowing, setWeiboFollowing] = useState<Candidate[]>([]);
  const [weiboFollowState, setWeiboFollowState] = useState<"idle" | "loading" | "ready" | "error">(
    "idle",
  );
  const [weiboFollowReason, setWeiboFollowReason] = useState("");
  const [weiboFollowReload, setWeiboFollowReload] = useState(0);
  const [pending, setPending] = useState<PendingPick[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [importingList, setImportingList] = useState(false);
  const [removingKey, setRemovingKey] = useState("");
  const [subscribedExpanded, setSubscribedExpanded] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const searchSeqRef = useRef(0);
  // 已成功加载过的 reload 标记：切回 tab 时复用列表，不重复请求
  const xFetchedReloadRef = useRef<number | null>(null);
  const weiboFetchedReloadRef = useRef<number | null>(null);
  const xHasListRef = useRef(false);
  const weiboHasListRef = useRef(false);
  const isPage = variant === "page";

  const subscribed = useMemo(() => new Set(sources.map((s) => feedKey(s))), [sources]);
  const subscribedLower = useMemo(
    () => new Set(sources.map((s) => feedKey(s).toLowerCase())),
    [sources],
  );
  const pendingKeys = useMemo(
    () => new Set(pending.map((row) => feedKey({ platform: row.platform, id: row.id }))),
    [pending],
  );

  const subscribedX = useMemo(() => sources.filter((s) => s.platform === "x"), [sources]);
  const subscribedXueqiu = useMemo(
    () => sources.filter((s) => s.platform === "xueqiu"),
    [sources],
  );
  const subscribedWeibo = useMemo(
    () => sources.filter((s) => s.platform === "weibo"),
    [sources],
  );
  const defaultX = useMemo(() => buildDefaultXPickerList(subscribedX), [subscribedX]);
  const subscribedXIds = useMemo(
    () => new Set(subscribedX.map((person) => String(person.id).toLowerCase())),
    [subscribedX],
  );
  const subscribedXueqiuIds = useMemo(
    () => new Set(subscribedXueqiu.map((person) => String(person.id).toLowerCase())),
    [subscribedXueqiu],
  );
  const subscribedWeiboIds = useMemo(
    () => new Set(subscribedWeibo.map((person) => String(person.id))),
    [subscribedWeibo],
  );
  const xFollowingRows = useMemo(
    () =>
      xFollowing.filter(
        (person) => person.id && !subscribedXIds.has(String(person.id).toLowerCase()),
      ),
    [subscribedXIds, xFollowing],
  );
  const weiboFollowingRows = useMemo(
    () =>
      weiboFollowing.filter((person) => person.id && !subscribedWeiboIds.has(String(person.id))),
    [subscribedWeiboIds, weiboFollowing],
  );
  const weiboSearchRows = useMemo(() => {
    const raw = search.trim();
    const q = raw.toLowerCase();
    const pool = [
      ...subscribedWeibo.map((s) => ({
        id: String(s.id),
        name: String(s.name || s.id),
        avatar: s.avatar,
      })),
      ...weiboFollowingRows,
      ...(remotePlatform === "weibo" ? remoteUsers : []),
    ];
    if (!q) return pool;
    const filtered = pool.filter(
      (p) => String(p.name || "").toLowerCase().includes(q) || String(p.id).toLowerCase().includes(q),
    );
    const spec = peekSourceInput(raw);
    if (!("error" in spec) && spec.platform === "weibo") {
      const exists = filtered.some((p) => String(p.id) === spec.id);
      if (!exists) {
        filtered.unshift({
          id: spec.id,
          name: "微博用户 " + spec.id,
          avatar: "",
        });
      }
    }
    return dedupeCandidates(filtered);
  }, [remotePlatform, remoteUsers, search, subscribedWeibo, weiboFollowingRows]);
  const xueqiuFollowingRows = useMemo(() => {
    const rows = following.filter((p) => p && p.id && p.name);
    return [...rows]
      .filter((p) => !subscribedXueqiuIds.has(String(p.id).toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }, [following, subscribedXueqiuIds]);

  const xueqiuSearchRows = useMemo(() => {
    const raw = search.trim();
    const q = raw.toLowerCase();
    const pool = [
      ...subscribedXueqiu.map((s) => ({
        id: String(s.id),
        name: String(s.name || s.id),
        avatar: s.avatar,
      })),
      ...xueqiuFollowingRows,
      ...(remotePlatform === "xueqiu" ? remoteUsers : []),
    ];
    if (!q) return pool;
    const filtered = pool.filter(
      (p) => String(p.name || "").toLowerCase().includes(q) || String(p.id).toLowerCase().includes(q),
    );
    const spec = peekSourceInput(raw);
    if (!("error" in spec) && spec.platform === "xueqiu") {
      const exists = filtered.some((p) => String(p.id) === spec.id);
      if (!exists) filtered.unshift({ id: spec.id, name: "雪球用户 " + spec.id, avatar: "" });
    }
    return dedupeCandidates(filtered);
  }, [remotePlatform, remoteUsers, search, subscribedXueqiu, xueqiuFollowingRows]);

  useEffect(() => {
    if (!active) return;
    setTab(fallbackPickerTab(initialTab || (status === "logged-in" ? "xueqiu" : "x")));
    setSearch("");
    setRemoteUsers([]);
    setRemotePlatform("");
    setError("");
    setPending([]);
    setConfirming(false);
    setRemovingKey("");
    // 重新打开面板时允许各平台再拉一次；同一次打开内切 tab 不重复请求
    xFetchedReloadRef.current = null;
    weiboFetchedReloadRef.current = null;
    xHasListRef.current = false;
    weiboHasListRef.current = false;
    setXFollowState("idle");
    setWeiboFollowState("idle");
    // 仅在弹窗打开/切换初始 tab 时重置，避免刷新登录态把当前平台切回首页
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, initialTab]);

  useEffect(() => {
    if (!active || tab !== "x") return;
    if (platformSessions.x !== "logged-in") return;
    if (xFetchedReloadRef.current === xFollowReload) return;
    let cancelled = false;
    const force = xFollowReload > 0;
    if (!xHasListRef.current || force) setXFollowState("loading");
    void onLoadXFollowing(force).then((result) => {
      if (cancelled) return;
      const users = Array.isArray(result.users) ? result.users : [];
      if (!result.ok && !users.length) {
        setXFollowReason(result.reason || "");
        setXFollowState("error");
        return;
      }
      setXFollowing(users);
      setXFollowReason(result.reason || "");
      setXFollowState("ready");
      xFetchedReloadRef.current = xFollowReload;
      xHasListRef.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, [active, tab, onLoadXFollowing, xFollowReload, platformSessions.x]);

  useEffect(() => {
    if (!active || tab !== "weibo") return;
    if (platformSessions.weibo !== "logged-in") return;
    if (weiboFetchedReloadRef.current === weiboFollowReload) return;
    let cancelled = false;
    const force = weiboFollowReload > 0;
    if (!weiboHasListRef.current || force) setWeiboFollowState("loading");
    void onLoadWeiboFollowing(force).then((result) => {
      if (cancelled) return;
      const users = Array.isArray(result.users) ? result.users : [];
      if (!result.ok && !users.length) {
        setWeiboFollowReason(result.reason || "");
        setWeiboFollowState("error");
        return;
      }
      setWeiboFollowing(users);
      setWeiboFollowReason(result.reason || "");
      setWeiboFollowState("ready");
      weiboFetchedReloadRef.current = weiboFollowReload;
      weiboHasListRef.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, [active, tab, onLoadWeiboFollowing, weiboFollowReload, platformSessions.weibo]);

  const executeRemoteSearch = useCallback(
    (rawQuery: string, targetTab: PickerPlatform) => {
      const q = rawQuery.trim();
      const seq = ++searchSeqRef.current;
      if (!q) {
        setRemoteUsers([]);
        setRemotePlatform("");
        setLoading(false);
        setError("");
        return;
      }
      const spec = peekSourceInput(q);
      if (!("error" in spec) && spec.platform === targetTab && /^https?:\/\//i.test(q)) {
        setRemoteUsers([]);
        setRemotePlatform(targetTab);
        setLoading(false);
        setError("");
        return;
      }
      setLoading(true);
      setError("");
      const request = targetTab === "x" ? onSearchX(q) : onSearchUsers(targetTab, q);
      void request
        .then((result) => {
          if (searchSeqRef.current !== seq) return;
          setLoading(false);
          setRemoteUsers(Array.isArray(result.users) ? result.users : []);
          setRemotePlatform(targetTab);
          setError(result.ok === false ? result.error || "搜索服务暂不可用" : "");
        })
        .catch(() => {
          if (searchSeqRef.current !== seq) return;
          setLoading(false);
          setRemoteUsers([]);
          setRemotePlatform(targetTab);
          setError("搜索请求失败，请稍后重试或直接粘贴主页链接");
        });
    },
    [onSearchUsers, onSearchX],
  );

  useEffect(() => {
    if (!active) return;
    const q = search.trim();
    if (!q) {
      searchSeqRef.current += 1;
      setRemoteUsers([]);
      setRemotePlatform("");
      setLoading(false);
      setError("");
      return;
    }
    const spec = peekSourceInput(q);
    if (!("error" in spec) && spec.platform === tab && /^https?:\/\//i.test(q)) {
      searchSeqRef.current += 1;
      setRemoteUsers([]);
      setRemotePlatform(tab);
      setLoading(false);
      setError("");
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(() => {
      executeRemoteSearch(q, tab);
    }, searchNonce > 0 ? 0 : 450);
    return () => window.clearTimeout(timer);
  }, [active, executeRemoteSearch, search, searchNonce, tab]);

  const xSearchMerged = useMemo(() => {
    const raw = search.trim();
    if (!raw) return [] as XSuggestion[];
    const localPool: XSuggestion[] = [
      ...defaultX.subscribed,
      ...xFollowingRows.map((u) => ({
        id: String(u.id).toLowerCase(),
        name: String(u.name || u.id),
        avatar: u.avatar,
      })),
      ...defaultX.suggestions,
    ];
    const localHits = filterXSuggestions(localPool, raw);
    const remote = remotePlatform === "x" ? remoteUsers : [];
    const merged = mergeXSearchResults(localHits, remote);
    const spec = peekSourceInput(raw);
    if (!("error" in spec) && spec.platform === "x") {
      const handle = String(spec.id).toLowerCase();
      if (!merged.some((item) => String(item.id).toLowerCase() === handle)) {
        merged.unshift({ id: handle, name: "@" + handle });
      }
    }
    return dedupeCandidates(merged);
  }, [search, defaultX, xFollowingRows, remotePlatform, remoteUsers]);

  const isSubscribed = (platform: PickerPlatform, id: string) => {
    const key = feedKey({ platform, id });
    return subscribed.has(key) || subscribedLower.has(key.toLowerCase());
  };

  const togglePending = (candidate: Candidate, platform: PickerPlatform) => {
    const key = feedKey({ platform, id: candidate.id });
    if (isSubscribed(platform, candidate.id)) {
      onSelectSubscribed(key);
      return;
    }
    setPending((prev) => {
      const exists = prev.some(
        (row) => feedKey({ platform: row.platform, id: row.id }) === key,
      );
      if (exists) return prev.filter((row) => feedKey({ platform: row.platform, id: row.id }) !== key);
      return [
        ...prev,
        {
          platform,
          id: String(candidate.id),
          name: candidate.name,
          avatar: candidate.avatar,
          followers: candidate.followers,
          verified: candidate.verified,
        },
      ];
    });
  };

  const removePending = (key: string) => {
    setPending((prev) =>
      prev.filter((row) => feedKey({ platform: row.platform, id: row.id }) !== key),
    );
  };

  const confirmPending = async () => {
    if (!pending.length || confirming) return;
    setConfirming(true);
    const queue = [...pending];
    const failed: PendingPick[] = [];
    for (const row of queue) {
      const result = await onAdopt({
        platform: row.platform,
        id: String(row.id),
        name: row.name,
        avatar: row.avatar,
      });
      if (!result.ok) failed.push(row);
    }
    setConfirming(false);
    if (failed.length) {
      setPending(failed);
      return;
    }
    setPending([]);
    onDismiss?.();
  };

  const removeRow = async (key: string) => {
    if (removingKey) return;
    setRemovingKey(key);
    try {
      await onRemoveSubscribed(key);
    } finally {
      setRemovingKey("");
    }
  };

  const renderRow = (candidate: Candidate, platform: PickerPlatform) => {
    const key = feedKey({ platform, id: candidate.id });
    const added = isSubscribed(platform, candidate.id);
    const selected = pendingKeys.has(key);
    const meta =
      platform === "x"
        ? "@" +
          candidate.id +
          (candidate.followers ? " · " + shortCount(candidate.followers) + " 粉丝" : "")
        : platformLabel(platform) +
          " · " +
          candidate.id +
          (candidate.followers ? " · " + shortCount(candidate.followers) + " 粉丝" : "");
    const label = candidate.name || candidate.id;
    // 已订阅的行不能整体当按钮用：里面还要放取消订阅按钮，按钮不能嵌套。
    if (added) {
      const removing = removingKey === key;
      return (
        <div
          key={key}
          data-subscribed="true"
          className="flex w-full items-center gap-1.5 rounded-lg py-1.5 pl-2 pr-1.5 transition-colors hover:bg-surface-subtle"
        >
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            disabled={removing}
            onClick={() => onSelectSubscribed(key)}
            aria-label={`打开 ${label} 的信息流`}
          >
            <span className="size-[30px] shrink-0">
              <Avatar name={label} avatar={candidate.avatar} platform={platform} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-semibold">{label}</span>
              <span className="block truncate text-[10.5px] text-muted-foreground">{meta}</span>
            </span>
          </button>
          <button
            type="button"
            disabled={confirming || removing}
            className="inline-flex h-6 shrink-0 items-center rounded-full border border-border bg-surface-subtle px-1.5 text-[10px] font-semibold leading-[1.45] text-muted-foreground transition-[color,background-color,border-color,transform] duration-[150ms] ease-[var(--ease-out)] hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive active:scale-[0.96] motion-reduce:active:scale-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
            onClick={() => void removeRow(key)}
            aria-label={`取消订阅 ${label}`}
          >
            {removing ? "移除中…" : "取消订阅"}
          </button>
        </div>
      );
    }
    return (
      <Button
        key={key}
        type="button"
        variant="ghost"
        role="option"
        aria-selected={selected}
        disabled={confirming}
        className={cn(
          "h-auto w-full justify-start gap-2 rounded-lg px-2 py-1.5 text-left font-normal",
          selected && "bg-surface-subtle",
        )}
        onClick={() => togglePending(candidate, platform)}
      >
        <span className="size-[30px] shrink-0">
          <Avatar
            name={label}
            avatar={candidate.avatar}
            platform={platform}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold">{label}</span>
          <span className="block truncate text-[10.5px] text-muted-foreground">{meta}</span>
        </span>
        <Badge variant={selected ? "default" : "secondary"} className="shrink-0 text-[10.5px]">
          {selected ? "已选" : "+ 选择"}
        </Badge>
      </Button>
    );
  };

  const xqSession = platformSessions.xueqiu;
  const xueqiuChecking = false;
  const xueqiuNeedsLogin = false;
  const xueqiuUnknown = false;
  const weiboSession = platformSessions.weibo;
  const weiboNeedsLogin = false;
  const weiboChecking = false;
  const weiboUnknown = false;

  const refreshPlatform = (platform: PickerPlatform) => {
    if (onRefreshPlatform) {
      onRefreshPlatform(platform);
    } else if (platform === "xueqiu") {
      onRetry();
    }
    if (platform === "x") setXFollowReload((value) => value + 1);
    else if (platform === "weibo") setWeiboFollowReload((value) => value + 1);
  };

  const isPlatformRefreshing = (platform: PickerPlatform): boolean => {
    if (platform === "x") return xFollowState === "loading";
    if (platform === "weibo") return weiboFollowState === "loading";
    return platformSessions.xueqiu === "checking" || status === "checking";
  };

  const renderPlatformRefreshButton = (platform: PickerPlatform) => {
    const busy = isPlatformRefreshing(platform);
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy || confirming}
        className="ml-auto h-6 gap-1 px-2 text-[10.5px]"
        onClick={() => refreshPlatform(platform)}
      >
        <RefreshCw className={cn("size-3", busy && "animate-spin")} />
        {busy ? "获取中…" : "刷新关注"}
      </Button>
    );
  };

  const currentLoggedIn =
    (tab === "xueqiu" && (platformSessions.xueqiu === "logged-in" || xueqiuFollowingRows.length > 0)) ||
    (tab === "weibo" && platformSessions.weibo === "logged-in") ||
    (tab === "x" && platformSessions.x === "logged-in");

  const renderCollapsibleSubscribed = (items: FeedSource[], platform: PickerPlatform) => {
    if (!items.length) return null;
    return (
      <div className="mt-1 border-t border-border/60 pt-1">
        <button
          type="button"
          className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[11px] font-semibold text-muted-foreground transition-colors hover:text-foreground"
          onClick={() => setSubscribedExpanded((prev) => !prev)}
          aria-expanded={subscribedExpanded}
        >
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 transition-transform duration-[150ms] ease-[var(--ease-out)] motion-reduce:transition-none",
              subscribedExpanded && "rotate-90",
            )}
          />
          <span className="tnum">已订阅 · {items.length}</span>
        </button>
        {subscribedExpanded ? items.map((s) => renderRow(s, platform)) : null}
      </div>
    );
  };

  let pickerBody: ReactNode;
  if (!search.trim() && !currentLoggedIn) {
    const activeSubscribed =
      tab === "xueqiu"
        ? subscribedXueqiu
        : tab === "weibo"
          ? subscribedWeibo
          : subscribedX;
    const onLoginCurrent =
      tab === "xueqiu" ? onLoginXueqiu : tab === "weibo" ? onLoginWeibo : onLoginX;
    pickerBody = (
      <div className="flex flex-col gap-0.5">
        <div className="mx-2 mb-1 flex items-center gap-2 rounded-lg bg-surface-subtle px-2.5 py-1.5 text-[11px] text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">
            {platformLabel(tab)}未登录 · 登录后可直选关注，免登录也可直接搜索
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={confirming}
            className="h-6 shrink-0 px-2 text-[10.5px]"
            onClick={onLoginCurrent}
          >
            去登录
          </Button>
        </div>
        {tab === "x" && defaultX.suggestions.length ? (
          <>
            <div className="px-2 py-1.5 text-[10.5px] font-semibold text-muted-foreground">
              热门推荐
            </div>
            <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
              {defaultX.suggestions.slice(0, 6).map((person) => renderRow(person, "x"))}
            </div>
          </>
        ) : (
          <StateEmpty
            title={`搜索${platformLabel(tab)}公开用户`}
            description={
              tab === "xueqiu"
                ? "输入昵称、用户 ID，或粘贴 xueqiu.com/u/主页链接。"
                : "输入昵称、用户 ID，或粘贴 weibo.com/u/主页链接。"
            }
          />
        )}
        {renderCollapsibleSubscribed(activeSubscribed, tab)}
      </div>
    );
  } else if (tab === "xueqiu") {
    if (search.trim()) {
      pickerBody = xueqiuSearchRows.length ? (
        <div className="flex flex-col gap-0.5">
          <div className="px-2 py-1.5 text-[10.5px] font-semibold text-muted-foreground">
            公开搜索结果 · {xueqiuSearchRows.length}
          </div>
          {xueqiuSearchRows.slice(0, 200).map((p) => renderRow(p, "xueqiu"))}
        </div>
      ) : (
        <StateEmpty
          title={loading ? "正在搜索公开用户" : "没有匹配的公开用户"}
          description={error || "可粘贴雪球主页链接或用户 ID。"}
        />
      );
    } else if (xueqiuChecking) {
      pickerBody = (
        <StateEmpty title="正在检测雪球登录" description="登录后可读取关注列表。">
          <Button type="button" onClick={() => refreshPlatform("xueqiu")}>
            重新检查
          </Button>
        </StateEmpty>
      );
    } else if (xueqiuNeedsLogin) {
      pickerBody = (
        <StateEmpty
          title="请先登录雪球"
          description={`登录后才能读取关注列表。状态：${sessionHint(xqSession)}`}
        >
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" variant="default" onClick={onLoginXueqiu}>
              去雪球登录
            </Button>
            <Button type="button" onClick={() => refreshPlatform("xueqiu")}>
              重新检查
            </Button>
          </div>
        </StateEmpty>
      );
    } else if (xueqiuUnknown) {
      pickerBody = (
        <StateEmpty
          title="雪球登录状态未知"
          description="可能是网络或页面未就绪，不代表未登录。可重试或前往雪球确认。"
        >
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" variant="default" onClick={onLoginXueqiu}>
              去雪球登录
            </Button>
            <Button type="button" onClick={() => refreshPlatform("xueqiu")}>
              重新检查
            </Button>
          </div>
        </StateEmpty>
      );
    } else {
      pickerBody = (
        <div className="flex flex-col gap-0.5">
          <div className="mb-1 flex flex-wrap items-center gap-2 px-2 py-1 text-[10.5px] text-muted-foreground">
            <span>雪球 · {sessionHint(xqSession)}</span>
            {renderPlatformRefreshButton("xueqiu")}
          </div>
          {renderCollapsibleSubscribed(subscribedXueqiu, "xueqiu")}
          <div className="px-2 py-1.5 text-[10.5px] font-semibold text-muted-foreground">
            我的关注 · {xueqiuFollowingRows.length}
          </div>
          {xueqiuFollowingRows.slice(0, 200).map((p) => renderRow(p, "xueqiu"))}
          {!xueqiuFollowingRows.length ? (
            <StateEmpty title="暂无雪球关注">
              <EmptyDescription className="text-[11px] leading-[1.6]">
                平台登录已关闭。直接搜索公开雪球用户，或粘贴用户主页链接即可添加。
              </EmptyDescription>
            </StateEmpty>
          ) : null}
        </div>
      );
    }
  } else if (tab === "weibo") {
    if (search.trim()) {
      pickerBody = weiboSearchRows.length ? (
        <div className="flex flex-col gap-0.5">
          <div className="px-2 py-1.5 text-[10.5px] font-semibold text-muted-foreground">
            公开搜索结果 · {weiboSearchRows.length}
          </div>
          {weiboSearchRows.slice(0, 200).map((p) => renderRow(p, "weibo"))}
        </div>
      ) : (
        <StateEmpty
          title={loading ? "正在搜索公开用户" : "没有匹配的公开用户"}
          description={error || "也可粘贴 weibo.com/u/用户ID 主页链接。"}
        />
      );
    } else if (weiboChecking) {
      pickerBody = (
        <StateEmpty title="正在检测微博登录" description="登录后可读取关注列表。">
          <Button type="button" onClick={() => refreshPlatform("weibo")}>
            重新检查
          </Button>
        </StateEmpty>
      );
    } else if (weiboNeedsLogin) {
      pickerBody = (
        <StateEmpty
          title="请先登录微博"
          description={`登录后才能读取关注列表。状态：${sessionHint(weiboSession)}`}
        >
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" variant="default" onClick={onLoginWeibo}>
              去微博登录
            </Button>
            <Button type="button" onClick={() => refreshPlatform("weibo")}>
              重新检查
            </Button>
          </div>
        </StateEmpty>
      );
    } else if (weiboUnknown) {
      pickerBody = (
        <StateEmpty
          title="微博登录状态未知"
          description="可能是网络或页面未就绪，不代表未登录。可重试或前往微博确认。"
        >
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" variant="default" onClick={onLoginWeibo}>
              去微博登录
            </Button>
            <Button type="button" onClick={() => refreshPlatform("weibo")}>
              重新检查
            </Button>
          </div>
        </StateEmpty>
      );
    } else {
      const followHint =
        weiboFollowReason === "NOT_LOGGED_IN"
          ? "平台登录已关闭。直接搜索公开微博用户，或粘贴公开主页链接即可添加。"
          : weiboFollowReason === "NO_SELF_UID"
            ? "已检测到登录痕迹，但未能识别当前账号。点上方「重新获取」再试一次。"
            : "没有读到微博关注列表。点上方「重新获取」再试一次。";
      pickerBody = (
        <div className="flex flex-col gap-0.5">
          <div className="mb-1 flex flex-wrap items-center gap-2 px-2 py-1 text-[10.5px] text-muted-foreground">
            <span>微博 · {sessionHint(weiboSession)}</span>
            {weiboFollowState === "loading" ? <span>· 正在读取关注</span> : null}
            {renderPlatformRefreshButton("weibo")}
          </div>
          {renderCollapsibleSubscribed(subscribedWeibo, "weibo")}
          <div className="px-2 py-1.5 text-[10.5px] font-semibold text-muted-foreground">
            我的关注 · {weiboFollowState === "ready" ? weiboFollowingRows.length : "…"}
          </div>
          {weiboFollowState === "loading" && !weiboFollowingRows.length ? (
            <div className="flex flex-col gap-2 p-2">
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
            </div>
          ) : null}
          {weiboFollowingRows.slice(0, 200).map((person) => renderRow(person, "weibo"))}
          {weiboFollowState !== "loading" && !weiboFollowingRows.length ? (
            <div className="px-3 py-3 text-[11px] leading-[1.6] text-muted-foreground">
              <p>{followHint}</p>
            </div>
          ) : null}
        </div>
      );
    }
  } else if (search.trim()) {
    if (loading && !xSearchMerged.length) {
      pickerBody = (
        <div className="flex flex-col gap-2 p-2">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      );
    } else if (!xSearchMerged.length) {
      pickerBody = <StateEmpty title={error || "未找到相关 X 账号"} />;
    } else {
      pickerBody = (
        <div className="flex flex-col gap-0.5">
          <div className="px-2 py-1.5 text-[10.5px] font-semibold text-muted-foreground">
            搜索结果 · {xSearchMerged.length} 位{loading ? " · 远端搜索中" : ""}
          </div>
          {xSearchMerged.map((u) => renderRow(u, "x"))}
          {error ? (
            <Alert className="mx-2 my-1 border-0 bg-transparent px-0 py-1">
              <AlertDescription className="text-[10.5px]">{error}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      );
    }
  } else {
    const followHint =
      xFollowReason === "NOT_LOGGED_IN"
        ? "平台登录已关闭。直接搜索公开 X 用户，或输入 @用户名即可添加。"
        : xFollowReason === "RATE_LIMITED"
          ? "X 暂时限制了关注列表，稍后再试。"
          : "没有读到 X 关注列表。";
    pickerBody = (
      <div className="flex flex-col gap-0.5">
        <div className="mb-1 flex flex-wrap items-center gap-2 px-2 py-1 text-[10.5px] text-muted-foreground">
          <span>X · {sessionHint(platformSessions.x)}</span>
          {xFollowState === "loading" ? <span>· 正在读取关注</span> : null}
          {renderPlatformRefreshButton("x")}
        </div>
        {renderCollapsibleSubscribed(subscribedX, "x")}
        <div className="px-2 py-1.5 text-[10.5px] font-semibold text-muted-foreground">
          热门推荐
        </div>
        <div className="grid grid-cols-1 gap-0.5 px-0.5 sm:grid-cols-2">
          {defaultX.suggestions.slice(0, 6).map((person) => renderRow(person, "x"))}
        </div>
        <div className="px-2 py-1.5 text-[10.5px] font-semibold text-muted-foreground">
          我的关注 · {xFollowState === "ready" ? xFollowingRows.length : "…"}
        </div>
        {xFollowState === "loading" && !xFollowingRows.length ? (
          <div className="flex flex-col gap-2 p-2">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : null}
        {xFollowingRows.map((person) => renderRow(person, "x"))}
        {xFollowState !== "loading" && !xFollowingRows.length ? (
          <div className="px-3 py-3 text-[11px] leading-[1.6] text-muted-foreground">
            <p>{followHint}</p>
            {xFollowState === "error" && xFollowReason !== "NOT_LOGGED_IN" ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={() => refreshPlatform("x")}
              >
                重新读取
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  const pendingChipBar = pending.length ? (
    <div className="reader-scrollbar flex max-h-[84px] shrink-0 flex-wrap items-center gap-1.5 overflow-y-auto rounded-[10px] border border-border bg-surface-subtle px-2 py-1.5">
      <span className="tnum text-[10.5px] font-semibold text-muted-foreground">
        已选 {pending.length} 人
      </span>
      {pending.map((row) => {
        const key = feedKey({ platform: row.platform, id: row.id });
        const label = row.name || row.id;
        return (
          <span
            key={key}
            className="inline-flex max-w-[140px] items-center gap-1 rounded-full border border-border bg-surface py-0.5 pl-2 pr-1 text-[11px] font-medium"
          >
            <span className="truncate">{label}</span>
            <button
              type="button"
              disabled={confirming}
              onClick={() => removePending(key)}
              aria-label={`取消选择 ${label}`}
              className="grid size-4 shrink-0 place-items-center rounded-full text-muted-foreground transition-[color,background-color,transform] duration-[140ms] ease-[var(--ease-out)] hover:bg-destructive/10 hover:text-destructive active:scale-[0.92] motion-reduce:active:scale-100"
            >
              <X className="size-3" />
            </button>
          </span>
        );
      })}
    </div>
  ) : null;

  const searchDisabled = confirming;

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col",
        isPage ? "gap-2.5 px-4 pb-4 pt-1" : "gap-2.5",
        className,
      )}
    >
      {isPage ? (
        <div className="shrink-0 space-y-1">
          <h2 className="text-[13px] font-semibold tracking-[-0.01em]">选择要订阅的用户</h2>
          <p className="text-[11px] leading-[1.55] text-muted-foreground">
            不需要平台账号登录；搜索公开用户并添加查看。Google 登录只用于同步订阅列表。
          </p>
        </div>
      ) : null}

      <Tabs
        value={tab}
        onValueChange={(value) => {
          searchSeqRef.current += 1;
          setTab(value as PickerPlatform);
          setSearch("");
          setRemoteUsers([]);
          setRemotePlatform("");
          setError("");
          setLoading(false);
          setSubscribedExpanded(false);
        }}
        className="flex min-h-0 flex-1 flex-col gap-2.5"
      >
        <TabsList className="picker-tabs grid h-9 w-full shrink-0 grid-cols-3 rounded-[10px] bg-muted p-[3px]">
            {PICKER_PLATFORMS.map((platform) => (
              <TabsTrigger
                key={platform}
                value={platform}
                title={platformLabel(platform)}
                className="gap-1.5 px-0 text-[11px] font-semibold"
              >
                <PlatformLogo platform={platform} className="size-[13px]" />
                <span className="truncate">{platformLabel(platform)}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        <FollowingList
          search={search}
          onSearchChange={(val) => {
            setSearch(val);
            setSearchNonce(0);
          }}
          onSearchSubmit={() => {
            if (search.trim()) executeRemoteSearch(search, tab);
          }}
          placeholder={
            tab === "x"
              ? "搜索 X 账号、@用户名，或粘贴主页链接"
              : tab === "weibo"
                ? "搜索微博昵称 / ID，或粘贴 weibo.com/u/ 链接"
                : "搜索雪球昵称 / ID，或粘贴 xueqiu.com/u/ 链接"
          }
          searchLabel={
            tab === "x"
              ? "搜索更多 X 账号"
              : tab === "weibo"
                ? "搜索微博用户"
                : "搜索雪球用户"
          }
          listLabel={
            tab === "x"
              ? "可选 X 用户"
              : tab === "weibo"
                ? "可选微博用户"
                : "可选雪球用户"
          }
          searchDisabled={searchDisabled}
          searching={loading}
          headerSlot={pendingChipBar}
          listClassName={isPage ? undefined : "min-h-[280px]"}
        >
          {pickerBody}
        </FollowingList>
      </Tabs>

      <div className={cn("flex shrink-0 gap-2", isPage ? "justify-stretch" : "justify-end")}>
        <Button
          type="button"
          variant="default"
          disabled={!pending.length || confirming || importingList}
          className={isPage ? "flex-1" : undefined}
          onClick={() => void confirmPending()}
        >
          {confirming
            ? "添加中…"
            : pending.length
              ? `确认添加 ${pending.length} 人`
              : "确认添加"}
        </Button>
        {isPage && onImportSubscriptions ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={confirming || importingList}
              onClick={() => importInputRef.current?.click()}
            >
              {importingList ? "导入中…" : "导入清单"}
            </Button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              aria-label="导入订阅清单 JSON"
              onChange={(event) => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                if (!file) return;
                setImportingList(true);
                setError("");
                void onImportSubscriptions(file).then((result) => {
                  setImportingList(false);
                  if (!result.ok) {
                    setError(result.error || "导入订阅清单失败");
                  } else if (!result.added) {
                    setError("清单中没有新的可导入订阅");
                  }
                  input.value = "";
                });
              }}
            />
          </>
        ) : null}
        {!isPage ? (
          <Button type="button" disabled={confirming} onClick={() => onDismiss?.()}>
            关闭
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function AddSourceDialog({
  open,
  onOpenChange,
  sources,
  following,
  status,
  platformSessions,
  initialTab = "x",
  onAdopt,
  onSelectSubscribed,
  onRemoveSubscribed,
  onSearchX,
  onSearchUsers,
  onLoadXFollowing,
  onLoadWeiboFollowing,
  onLoginXueqiu,
  onLoginX,
  onLoginWeibo,
  onRetry,
  onRefreshPlatform,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: FeedSource[];
  following: Array<{ id: string; name: string; avatar?: string }>;
  status: string;
  platformSessions: PlatformSessions;
  initialTab?: PickerPlatform;
  onAdopt: (candidate: {
    platform: PickerPlatform;
    id: string;
    name?: string;
    avatar?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onSelectSubscribed: (feedKey: string) => void;
  onRemoveSubscribed: (feedKey: string) => Promise<void> | void;
  onSearchX: (query: string) => Promise<{ ok: boolean; users: Candidate[]; error?: string }>;
  onSearchUsers: (
    platform: "xueqiu" | "weibo",
    query: string,
  ) => Promise<{ ok: boolean; users: Candidate[]; error?: string }>;
  onLoadXFollowing: (force?: boolean) => Promise<{ ok: boolean; users: Candidate[]; reason?: string }>;
  onLoadWeiboFollowing: (force?: boolean) => Promise<{ ok: boolean; users: Candidate[]; reason?: string }>;
  onLoginXueqiu: () => void;
  onLoginX: () => void;
  onLoginWeibo: () => void;
  onRetry: () => void;
  onRefreshPlatform?: (platform: PickerPlatform) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="top-[4%] h-[min(92%,680px)] max-h-[min(92%,680px)] overflow-hidden"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>选择要订阅的用户</DialogTitle>
          <DialogDescription>
            已登录平台可直接勾选关注列表；未登录也可直接搜索公开用户或粘贴主页链接。
          </DialogDescription>
        </DialogHeader>

        <AddSourcePanel
          active={open}
          sources={sources}
          following={following}
          status={status}
          platformSessions={platformSessions}
          initialTab={initialTab}
          variant="dialog"
          onAdopt={onAdopt}
          onSelectSubscribed={onSelectSubscribed}
          onRemoveSubscribed={onRemoveSubscribed}
          onSearchX={onSearchX}
          onSearchUsers={onSearchUsers}
          onLoadXFollowing={onLoadXFollowing}
          onLoadWeiboFollowing={onLoadWeiboFollowing}
          onLoginXueqiu={onLoginXueqiu}
          onLoginX={onLoginX}
          onLoginWeibo={onLoginWeibo}
          onRetry={onRetry}
          onRefreshPlatform={onRefreshPlatform}
          onDismiss={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
