import { useCallback } from "react";
import type { FeedSource } from "@/lib/config";
import {
  createSubscriptionBackup,
  formatSubscriptionShareText,
  parseSubscriptionBackup,
} from "@/lib/subscription-backup";

type ImportResult = {
  ok: boolean;
  added: number;
  total: number;
  error?: string;
};

/**
 * 订阅列表的导出、导入与分享文案复制，供 ReaderApp 与 HomeApp 共享。
 */
export function useSubscriptionBackup(
  sources: FeedSource[],
  importSources: (sources: FeedSource[]) => Promise<ImportResult>,
) {
  const exportSubscriptions = useCallback(() => {
    try {
      const backup = createSubscriptionBackup(sources);
      const blob = new Blob([JSON.stringify(backup, null, 2) + "\n"], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `lesen-subscriptions-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { ok: true as const, count: backup.sources.length };
    } catch {
      return { ok: false as const, count: 0, error: "无法生成订阅备份文件" };
    }
  }, [sources]);

  const importSubscriptions = useCallback(
    async (file: File) => {
      if (file.size > 1024 * 1024) {
        return { ok: false as const, added: 0, total: 0, error: "备份文件不能超过 1 MB" };
      }
      try {
        const backup = parseSubscriptionBackup(await file.text());
        const result = await importSources(backup.sources);
        return { ...result, imported: backup.sources.length };
      } catch (error) {
        return {
          ok: false as const,
          added: 0,
          total: sources.length,
          error: error instanceof Error ? error.message : "无法读取订阅备份",
        };
      }
    },
    [importSources, sources.length],
  );

  const copyShareText = useCallback(async () => {
    const text = formatSubscriptionShareText(sources);
    if (!text) {
      return { ok: false as const, count: 0, error: "当前还没有可分享的订阅" };
    }
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true as const, count: sources.length };
    } catch {
      return { ok: false as const, count: 0, error: "无法写入剪贴板，请手动导出订阅文件" };
    }
  }, [sources]);

  return { exportSubscriptions, importSubscriptions, copyShareText };
}
