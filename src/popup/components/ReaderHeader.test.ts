import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialReaderMode, ReaderHeader } from "./ReaderHeader";

afterEach(() => vi.unstubAllGlobals());

describe("reader mode header", () => {
  it("defaults to feed and accepts square and subscriptions routes", () => {
    vi.stubGlobal("location", { search: "" });
    expect(initialReaderMode()).toBe("feed");
    vi.stubGlobal("location", { search: "?demo=timeline&view=square" });
    expect(initialReaderMode()).toBe("square");
    vi.stubGlobal("location", { search: "?view=subscriptions" });
    expect(initialReaderMode()).toBe("subscriptions");
    vi.stubGlobal("location", { search: "?view=unknown" });
    expect(initialReaderMode()).toBe("feed");
  });

  it("shows all three modes in order (动态, 广场, 特别关注) and compact header actions", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderHeader, {
        mode: "square",
        onModeChange: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenAccount: vi.fn(),
        onOpenHome: vi.fn(),
      }),
    );
    expect(html).toContain("阅读模式");
    const feedIdx = html.indexOf(">动态<");
    const squareIdx = html.indexOf(">广场<");
    const subsIdx = html.indexOf(">特别关注<");
    expect(feedIdx).toBeGreaterThan(-1);
    expect(squareIdx).toBeGreaterThan(feedIdx);
    expect(subsIdx).toBeGreaterThan(squareIdx);
    expect(html.match(/aria-label="打开设置"/g)).toHaveLength(1);
    expect(html.match(/aria-label="更多操作"/g)).toHaveLength(1);
    expect(html).not.toContain('aria-label="账号登录"');
    expect(html).not.toContain('aria-label="打开首页"');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).not.toContain("刷新特别关注");
  });

  it("places view actions (refresh) before system actions (settings, more) without search", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderHeader, {
        mode: "subscriptions",
        onModeChange: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenAccount: vi.fn(),
        onOpenHome: vi.fn(),
        onRefresh: vi.fn(),
        onSwitchSurface: vi.fn(),
        shellMode: "sidebar",
        refreshing: true,
      }),
    );
    const refreshIdx = html.indexOf('aria-label="刷新特别关注"');
    const settingsIdx = html.indexOf('aria-label="打开设置"');
    const moreIdx = html.indexOf('aria-label="更多操作"');
    expect(html).not.toContain('aria-label="搜索帖子"');
    expect(refreshIdx).toBeGreaterThan(-1);
    expect(settingsIdx).toBeGreaterThan(refreshIdx);
    expect(moreIdx).toBeGreaterThan(settingsIdx);
    expect(html).toContain("disabled");
    expect(html).not.toContain("refresh-progress-bar");

    const feedHtml = renderToStaticMarkup(
      createElement(ReaderHeader, {
        mode: "feed",
        onModeChange: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenAccount: vi.fn(),
        onOpenHome: vi.fn(),
        onRefresh: vi.fn(),
      }),
    );
    expect(feedHtml).toContain("刷新动态");

    const squareHtml = renderToStaticMarkup(
      createElement(ReaderHeader, {
        mode: "square",
        onModeChange: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenAccount: vi.fn(),
        onOpenHome: vi.fn(),
        onRefresh: vi.fn(),
      }),
    );
    expect(squareHtml).toContain("刷新广场");
  });

  it("reflects signed-in account state on the more menu trigger", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderHeader, {
        mode: "feed",
        onModeChange: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenAccount: vi.fn(),
        account: {
          id: "u1",
          email: "reader@example.com",
          nickname: "温浩明",
          avatarUrl: null,
        },
      }),
    );
    expect(html).toContain("更多操作（已登录：温浩明）");
  });

  it("reflects pending update and post-update notices on the settings button", () => {
    const pendingHtml = renderToStaticMarkup(
      createElement(ReaderHeader, {
        mode: "feed",
        onModeChange: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenAccount: vi.fn(),
        version: "1.8.11",
        hasUpdateNotice: true,
        pendingUpdateVersion: "1.8.12",
      }),
    );
    expect(pendingHtml).toContain("设置（发现新版本 v1.8.12）");

    const updatedHtml = renderToStaticMarkup(
      createElement(ReaderHeader, {
        mode: "feed",
        onModeChange: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenAccount: vi.fn(),
        version: "1.8.11",
        hasUpdateNotice: true,
      }),
    );
    expect(updatedHtml).toContain("设置（已更新至新版本）");
  });
});
