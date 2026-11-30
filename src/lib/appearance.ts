/** 阅读器外观：主题风格 × 明暗 × 字体 × 整体尺寸（可跟随系统明暗） */

export const THEME_STYLES = ["graphite", "paper", "noir", "moss", "tide", "clay"] as const;
export type ThemeStyle = (typeof THEME_STYLES)[number];

export const COLOR_SCHEMES = ["light", "dark", "system"] as const;
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

/**
 * 免费/系统级阅读字体。扩展 CSP 不允许拉外网字体，因此全部走本机已装字体栈；
 * 优先常见开源阅读字体（霞鹜文楷、思源、Noto），再回退到系统黑体/宋体/楷体。
 */
export const READING_FONTS = ["system", "sans", "serif", "kai", "yuan", "wenkai"] as const;
export type ReadingFont = (typeof READING_FONTS)[number];

/** 整体尺寸：正文、元信息与基础 UI 字号一起缩放 */
export const READING_SIZES = ["sm", "md", "lg", "xl"] as const;
export type ReadingSize = (typeof READING_SIZES)[number];

export type Appearance = {
  themeStyle: ThemeStyle;
  colorScheme: ColorScheme;
  readingFont: ReadingFont;
  readingSize: ReadingSize;
};

export const DEFAULT_APPEARANCE: Appearance = {
  themeStyle: "graphite",
  colorScheme: "light",
  readingFont: "system",
  readingSize: "md",
};

const MIRROR_KEY = "owlivo.appearance";

/** 本页 URL ?theme=&scheme=&font=&size= 覆盖；会话内优先生效，不写回 storage */
let sessionUrlOverride: Partial<Appearance> | null = null;

export function getSessionUrlOverride(): Partial<Appearance> | null {
  return sessionUrlOverride;
}

/** 用户在设置里改外观后清除 URL 会话覆盖 */
export function clearSessionUrlOverride(): void {
  sessionUrlOverride = null;
}

export function mergeAppearance(
  stored:
    | {
        themeStyle?: unknown;
        colorScheme?: unknown;
        readingFont?: unknown;
        readingSize?: unknown;
      }
    | null
    | undefined,
): Appearance {
  const base = normalizeAppearance(stored);
  if (!sessionUrlOverride) return base;
  return normalizeAppearance({
    themeStyle: sessionUrlOverride.themeStyle ?? base.themeStyle,
    colorScheme: sessionUrlOverride.colorScheme ?? base.colorScheme,
    readingFont: sessionUrlOverride.readingFont ?? base.readingFont,
    readingSize: sessionUrlOverride.readingSize ?? base.readingSize,
  });
}

export function isThemeStyle(value: unknown): value is ThemeStyle {
  return THEME_STYLES.includes(value as ThemeStyle);
}

export function isColorScheme(value: unknown): value is ColorScheme {
  return COLOR_SCHEMES.includes(value as ColorScheme);
}

export function isReadingFont(value: unknown): value is ReadingFont {
  return READING_FONTS.includes(value as ReadingFont);
}

export function isReadingSize(value: unknown): value is ReadingSize {
  return READING_SIZES.includes(value as ReadingSize);
}

export function normalizeThemeStyle(value: unknown): ThemeStyle {
  return isThemeStyle(value) ? value : DEFAULT_APPEARANCE.themeStyle;
}

export function normalizeColorScheme(value: unknown): ColorScheme {
  return isColorScheme(value) ? value : DEFAULT_APPEARANCE.colorScheme;
}

export function normalizeReadingFont(value: unknown): ReadingFont {
  return isReadingFont(value) ? value : DEFAULT_APPEARANCE.readingFont;
}

export function normalizeReadingSize(value: unknown): ReadingSize {
  return isReadingSize(value) ? value : DEFAULT_APPEARANCE.readingSize;
}

export function normalizeAppearance(
  input:
    | {
        themeStyle?: unknown;
        colorScheme?: unknown;
        readingFont?: unknown;
        readingSize?: unknown;
      }
    | null
    | undefined,
): Appearance {
  return {
    themeStyle: normalizeThemeStyle(input?.themeStyle),
    colorScheme: normalizeColorScheme(input?.colorScheme),
    readingFont: normalizeReadingFont(input?.readingFont),
    readingSize: normalizeReadingSize(input?.readingSize),
  };
}

export function resolveColorScheme(
  scheme: ColorScheme,
  prefersDark = matchPrefersDark(),
): "light" | "dark" {
  if (scheme === "light") return "light";
  if (scheme === "dark") return "dark";
  return prefersDark ? "dark" : "light";
}

export function matchPrefersDark(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

export function readAppearanceMirror(): Appearance | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(MIRROR_KEY);
    if (!raw) return null;
    return normalizeAppearance(JSON.parse(raw) as Appearance);
  } catch {
    return null;
  }
}

export function writeAppearanceMirror(appearance: Appearance): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(MIRROR_KEY, JSON.stringify(normalizeAppearance(appearance)));
  } catch {
    // 隐私模式等写失败时忽略；chrome.storage 仍是权威源
  }
}

export function readAppearanceFromSearch(
  search = typeof location !== "undefined" ? location.search : "",
): Partial<Appearance> {
  try {
    const params = new URLSearchParams(search);
    const out: Partial<Appearance> = {};
    const theme = params.get("theme");
    const scheme = params.get("scheme");
    const font = params.get("font");
    const size = params.get("size");
    if (isThemeStyle(theme)) out.themeStyle = theme;
    if (isColorScheme(scheme)) out.colorScheme = scheme;
    if (isReadingFont(font)) out.readingFont = font;
    if (isReadingSize(size)) out.readingSize = size;
    return out;
  } catch {
    return {};
  }
}

/** 同步写到 <html>：data-theme / data-font / data-size + .dark + color-scheme + 字体栈变量 */
export function applyAppearance(
  appearance: Appearance,
  prefersDark = matchPrefersDark(),
): "light" | "dark" {
  const next = normalizeAppearance(appearance);
  const resolved = resolveColorScheme(next.colorScheme, prefersDark);
  const root = document.documentElement;
  root.dataset.theme = next.themeStyle;
  root.dataset.font = next.readingFont;
  root.dataset.size = next.readingSize;
  // 内联写入字体栈，避免仅靠 data-font 选择器时被主题层 / 继承解析拖住
  root.style.setProperty("--font-sans-stack", readingFontStack(next.readingFont));
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
  writeAppearanceMirror(next);
  return resolved;
}

/**
 * 入口首帧调用：URL 覆盖 > localStorage 镜像 > 默认。
 * chrome.storage 加载后再 merge（URL 会话覆盖仍优先）。
 */
export function bootstrapAppearance(
  search = typeof location !== "undefined" ? location.search : "",
): Appearance {
  const fromUrl = readAppearanceFromSearch(search);
  sessionUrlOverride =
    fromUrl.themeStyle || fromUrl.colorScheme || fromUrl.readingFont || fromUrl.readingSize
      ? fromUrl
      : null;
  const mirrored = readAppearanceMirror();
  const appearance = mergeAppearance({
    themeStyle: mirrored?.themeStyle,
    colorScheme: mirrored?.colorScheme,
    readingFont: mirrored?.readingFont,
    readingSize: mirrored?.readingSize,
  });
  applyAppearance(appearance);
  return appearance;
}

export type ThemeSwatch = {
  bg: string;
  rail: string;
  fg: string;
  muted: string;
  border: string;
  accent: string;
};

export const THEME_STYLE_OPTIONS: Array<{
  value: ThemeStyle;
  label: string;
  hint: string;
  light: ThemeSwatch;
  dark: ThemeSwatch;
}> = [
  {
    value: "graphite",
    label: "素白",
    hint: "纯白极简",
    light: {
      bg: "#FFFFFF",
      rail: "#F7F7F8",
      fg: "#18181B",
      muted: "#71717A",
      border: "#ECECEF",
      accent: "#2B59C3",
    },
    dark: {
      bg: "#101114",
      rail: "#0B0C0E",
      fg: "#EDEDEF",
      muted: "#8E8E96",
      border: "#23252B",
      accent: "#6D9BF1",
    },
  },
  {
    value: "paper",
    label: "暖宣",
    hint: "象牙朱砂",
    light: {
      bg: "#FAF8F2",
      rail: "#F2EFE6",
      fg: "#1F1D1A",
      muted: "#6B665D",
      border: "#E8E3D7",
      accent: "#B54434",
    },
    dark: {
      bg: "#161412",
      rail: "#110F0E",
      fg: "#E4DFD5",
      muted: "#989288",
      border: "#2A2723",
      accent: "#DF7665",
    },
  },
  {
    value: "noir",
    label: "墨白",
    hint: "极简电纸",
    light: {
      bg: "#FFFFFF",
      rail: "#F5F5F4",
      fg: "#141413",
      muted: "#666662",
      border: "#E7E7E4",
      accent: "#18181B",
    },
    dark: {
      bg: "#0E0E10",
      rail: "#09090B",
      fg: "#F0F0F2",
      muted: "#909096",
      border: "#242428",
      accent: "#EAEAEF",
    },
  },
  {
    value: "moss",
    label: "松烟",
    hint: "清透护眼",
    light: {
      bg: "#F6F9F6",
      rail: "#EDF3EE",
      fg: "#1A241E",
      muted: "#58685F",
      border: "#DFEAE2",
      accent: "#2A6F58",
    },
    dark: {
      bg: "#111714",
      rail: "#0C110E",
      fg: "#DCE5DF",
      muted: "#8A9C92",
      border: "#222E27",
      accent: "#5CB898",
    },
  },
  {
    value: "tide",
    label: "晴岚",
    hint: "冷调静读",
    light: {
      bg: "#F7F9FC",
      rail: "#EEF2F7",
      fg: "#16202A",
      muted: "#5B6877",
      border: "#E1E7F0",
      accent: "#3B5CCC",
    },
    dark: {
      bg: "#10151C",
      rail: "#0B0F14",
      fg: "#DDE5EE",
      muted: "#8B99AA",
      border: "#222C38",
      accent: "#7AA2F7",
    },
  },
  {
    value: "clay",
    label: "杏仁",
    hint: "温润羊皮",
    light: {
      bg: "#F7F1E5",
      rail: "#EFE7D7",
      fg: "#2A2018",
      muted: "#6E5F51",
      border: "#E5DAC6",
      accent: "#A45A2A",
    },
    dark: {
      bg: "#181410",
      rail: "#120F0C",
      fg: "#E5DCD0",
      muted: "#9D9082",
      border: "#2E261F",
      accent: "#DFA064",
    },
  },
];

export const COLOR_SCHEME_OPTIONS: Array<{ value: ColorScheme; label: string }> = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "system", label: "跟随系统" },
];

export const READING_FONT_OPTIONS: Array<{
  value: ReadingFont;
  label: string;
  hint: string;
  stack: string;
}> = [
  {
    value: "system",
    label: "系统",
    hint: "苹方现代",
    stack:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif',
  },
  {
    value: "sans",
    label: "冬青黑",
    hint: "书刊利落",
    stack:
      '"Inter", "Helvetica Neue", "Hiragino Sans GB", "MiSans", "HarmonyOS Sans SC", "Source Han Sans SC", "Noto Sans SC", "PingFang SC", sans-serif',
  },
  {
    value: "serif",
    label: "书宋",
    hint: "长文沉浸",
    stack:
      '"New York", "Iowan Old Style", Georgia, "Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", "Noto Serif CJK SC", SimSun, serif',
  },
  {
    value: "kai",
    label: "雅楷",
    hint: "书卷温润",
    stack:
      '"Iowan Old Style", Georgia, "Kaiti SC", STKaiti, KaiTi, "AR PL UKai CN", "Noto Serif SC", serif',
  },
  {
    value: "yuan",
    label: "柔圆",
    hint: "轻松柔和",
    stack:
      '"SF Pro Rounded", ui-rounded, "Yuanti SC", STYuanti, "Hiragino Maru Gothic ProN", "PingFang SC", system-ui, sans-serif',
  },
  {
    value: "wenkai",
    label: "霞鹜文楷",
    hint: "手写气质",
    stack:
      'Georgia, "LXGW WenKai", "LXGW WenKai Screen", "LXGW WenKai Lite", "Kaiti SC", STKaiti, KaiTi, "Noto Serif SC", serif',
  },
];

export const READING_SIZE_OPTIONS: Array<{
  value: ReadingSize;
  label: string;
  hint: string;
}> = [
  { value: "sm", label: "小", hint: "更紧凑" },
  { value: "md", label: "标准", hint: "默认" },
  { value: "lg", label: "大", hint: "更舒展" },
  { value: "xl", label: "特大", hint: "远距离" },
];

export function readingFontStack(font: ReadingFont): string {
  return (
    READING_FONT_OPTIONS.find((item) => item.value === font)?.stack || READING_FONT_OPTIONS[0].stack
  );
}
