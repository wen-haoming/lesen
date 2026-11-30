import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { RuntimeRequestContext } from "@/popup/ReaderApp";
import { sendRuntime } from "@/lib/chrome-api";
import type { FollowingFeedPlatform, FollowingFeedResponse } from "@/lib/following-feed";
import {
  createFollowingFeedClient,
  emptyFollowingFeed,
  trackFollowingFeedRefresh,
} from "@/lib/following-feed-state";

const EMPTY = emptyFollowingFeed();
type Sender = (message: Record<string, unknown>) => Promise<FollowingFeedResponse>;
const followingFeedClients = new WeakMap<Sender, ReturnType<typeof createFollowingFeedClient>>();

function getFollowingFeedClient(sender: Sender) {
  let client = followingFeedClients.get(sender);
  if (!client) {
    client = createFollowingFeedClient(sender);
    followingFeedClients.set(sender, client);
  }
  return client;
}

export function useFollowingFeed({
  platform,
  active,
  previewMode,
  sessionStatus,
  pageSize,
}: {
  platform: FollowingFeedPlatform;
  active: boolean;
  previewMode: boolean;
  sessionStatus?: string;
  pageSize?: number;
}) {
  const runtimeRequest = useContext(RuntimeRequestContext);
  const client = useMemo(
    () => getFollowingFeedClient((runtimeRequest || sendRuntime) as Sender),
    [runtimeRequest],
  );
  const resources = useSyncExternalStore(
    client.subscribe,
    client.getSnapshot,
    client.getSnapshot,
  );
  const resource = previewMode ? EMPTY : resources[platform] || EMPTY;
  const [, setClock] = useState(0);
  const prevSessionRef = useRef(sessionStatus);
  const pageSizeRef = useRef(pageSize);
  pageSizeRef.current = pageSize;

  useEffect(() => {
    if (!active || previewMode) return;
    const cached = client.getSnapshot()[platform];
    if (!cached?.attempted) {
      void client.load(platform, { active: true, count: pageSizeRef.current });
    }
  }, [platform, active, previewMode, client]);

  useEffect(() => {
    const prev = prevSessionRef.current;
    prevSessionRef.current = sessionStatus;
    if (!active || previewMode) return;
    if (prev && prev !== "logged-in" && sessionStatus === "logged-in") {
      void client.load(platform, { active: true, force: true, count: pageSizeRef.current });
    }
  }, [sessionStatus, active, previewMode, platform, client]);

  useEffect(() => {
    if (!active || previewMode) return;
    const onRefresh = (event: Event) => {
      const targetPlatform = (event as CustomEvent<{ platform?: FollowingFeedPlatform }>).detail
        ?.platform;
      if (targetPlatform && targetPlatform !== platform) return;
      void trackFollowingFeedRefresh(() =>
        client.load(platform, { active: true, force: true, count: pageSizeRef.current }),
      );
    };
    window.addEventListener("owlivo-refresh-following-feed", onRefresh);
    return () => window.removeEventListener("owlivo-refresh-following-feed", onRefresh);
  }, [active, previewMode, platform, client]);

  useEffect(() => {
    if (!active || previewMode || resource.retryAt <= Date.now()) return;
    const timer = window.setTimeout(
      () => setClock((clock) => clock + 1),
      resource.retryAt - Date.now() + 1,
    );
    return () => window.clearTimeout(timer);
  }, [active, previewMode, resource.retryAt]);

  return {
    resource,
    refresh: () =>
      trackFollowingFeedRefresh(() =>
        client.load(platform, {
          active: active && !previewMode,
          force: true,
          count: pageSizeRef.current,
        }),
      ),
    loadMore: () =>
      client.load(platform, {
        active: active && !previewMode,
        more: true,
        count: pageSizeRef.current,
      }),
  };
}
