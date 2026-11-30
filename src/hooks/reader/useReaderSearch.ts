import { useCallback, type MutableRefObject } from "react";
import { isSupportedPlatform } from "@/lib/config";
import { sendRuntime } from "@/lib/chrome-api";
import { X_SUGGESTIONS } from "@/lib/x-suggestions";
import { asPickerCandidates } from "./reader-types";

/**
 * 信息源搜索与关注列表拉取，从 useReader 拆出以降低主 Hook 体积。
 */
export function useReaderSearch(previewModeRef: MutableRefObject<boolean>) {
  const searchXUsers = useCallback(
    async (query: string) => {
      if (previewModeRef.current) {
        // 演示远端池：含完整推荐基线，便于与本地过滤合并（如 karpathy）
        const q = String(query || "")
          .trim()
          .toLowerCase()
          .replace(/^@/, "");
        if (!q) return { ok: true, users: [], error: "" };
        const pool = [
          ...X_SUGGESTIONS.map((s) => ({ id: s.id, name: s.name, followers: 0 })),
          { id: "preview_x", name: "Demo X User", followers: 0 },
        ];
        const users = pool.filter(
          (u) => u.id.toLowerCase().includes(q) || u.name.toLowerCase().includes(q),
        );
        return { ok: true, users, error: "" };
      }
      const response = await sendRuntime({ type: "POPUP_SEARCH_X_USERS", query });
      return {
        ok: response.ok !== false,
        users: asPickerCandidates(response.users),
        error: response.error ? String(response.error) : "",
      };
    },
    [previewModeRef],
  );

  const searchUsers = useCallback(
    async (platform: "xueqiu" | "weibo", query: string) => {
      if (!isSupportedPlatform(platform)) {
        return { ok: false, users: [], error: "UNSUPPORTED_PLATFORM" };
      }
      if (previewModeRef.current) return { ok: true, users: [], error: "" };
      const response = await sendRuntime({ type: "POPUP_SEARCH_USERS", platform, query });
      return {
        ok: response.ok !== false,
        users: asPickerCandidates(response.users),
        error:
          String(response.error || "") === "NO_RESULTS"
            ? ""
            : response.error
              ? String(response.error)
              : "",
      };
    },
    [previewModeRef],
  );

  const loadXFollowing = useCallback(
    async (force = false) => {
      if (previewModeRef.current) return { ok: true, users: [], reason: "preview" };
      const response = await sendRuntime({ type: "POPUP_X_FOLLOWING", force: !!force });
      return {
        ok: response.ok === true,
        users: asPickerCandidates(response.users),
        reason: response.reason ? String(response.reason) : "",
      };
    },
    [previewModeRef],
  );

  const loadWeiboFollowing = useCallback(
    async (force = false) => {
      if (previewModeRef.current) {
        return {
          ok: true,
          users: [
            { id: "20001", name: "演示微博用户甲", avatar: "", followers: 1200 },
            { id: "20002", name: "演示微博用户乙", avatar: "", followers: 860 },
          ],
          reason: "preview",
        };
      }
      const response = await sendRuntime({ type: "POPUP_WEIBO_FOLLOWING", force: !!force });
      return {
        ok: response.ok === true,
        users: asPickerCandidates(response.users),
        reason: response.reason ? String(response.reason) : "",
      };
    },
    [previewModeRef],
  );

  return { searchXUsers, searchUsers, loadXFollowing, loadWeiboFollowing };
}
