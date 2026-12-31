/**
 * 主题调色板：预设 × 深浅，外加自定义主色。
 *
 * 模板的配色不写在 partial 里：partial 只用命名色（class="cm-fg" 之类），
 * style.css 里放 {{token}} 占位，由 applyTokens 按当前调色板替换。
 * 这样同一份 HTML 片段可以分别套上浅色与深色两套配色（README 用 <picture> 自动切），
 * 新增一套预设也只需在这里加一行颜色表，不用动模板。
 */

export const PRESETS = ["github", "tokyonight", "gruvbox", "radical", "transparent"] as const
export type PresetName = (typeof PRESETS)[number]

export type ThemeMode = "light" | "dark"

export interface Palette {
  preset: string
  mode: ThemeMode
  /** 画布背景；transparent 预设为 "none"（无背景，叠在宿主页面之上） */
  background: string
  fg: string
  muted: string
  border: string
  accent: string
  /** 主色上的文字颜色（monogram 首字母等），按主色亮度选黑或白 */
  accentFg: string
  card: string
  track: string
  /** 贡献日历 5 档色阶：0 为空格子，4 为最深 */
  cal: [string, string, string, string, string]
  /** 语义色（正向）：柱状图 / 进度 / 互关徽章，不随 accent 变化 */
  good: string
  /** 通用图标灰：所有 16px 线性图标统一用它，不抢主色 */
  icon: string
  /** 是否由用户指定了 accent（色阶是按主色推导出来的） */
  customAccent: boolean
}

interface Scheme {
  bg: string
  fg: string
  muted: string
  border: string
  accent: string
  card: string
  track: string
  cal: [string, string, string, string, string]
  good: string
}

/** 图标灰固定不随深浅/预设变化（与 GitHub 的 icon 前景一致） */
const ICON_GRAY = "#959da5"

const GITHUB_LIGHT: Scheme = {
  bg: "#ffffff", fg: "#1f2328", muted: "#656d76", border: "#d0d7de",
  accent: "#0969da", card: "#f6f8fa", track: "#eaeef2",
  cal: ["#ebedf0", "#9be9a8", "#40c463", "#30a14e", "#216e39"], good: "#1a7f37",
}
const GITHUB_DARK: Scheme = {
  bg: "#0d1117", fg: "#e6edf3", muted: "#8b949e", border: "#30363d",
  accent: "#58a6ff", card: "#161b22", track: "#21262d",
  cal: ["#161b22", "#0e4429", "#006d32", "#26a641", "#39d353"], good: "#3fb950",
}

const SCHEMES: Record<PresetName, { light: Scheme; dark: Scheme }> = {
  github: { light: GITHUB_LIGHT, dark: GITHUB_DARK },
  tokyonight: {
    light: {
      bg: "#e1e2e7", fg: "#3760bf", muted: "#5f6fa5", border: "#a8aecb",
      accent: "#2e7de9", card: "#d4d6e4", track: "#c4c8da",
      cal: ["#ccd0e0", "#9ece6a", "#73da70", "#41a6b5", "#2e7de9"], good: "#2e7d32",
    },
    dark: {
      bg: "#1a1b26", fg: "#c0caf5", muted: "#787fa6", border: "#2f334d",
      accent: "#7aa2f7", card: "#222436", track: "#292e42",
      cal: ["#1f2335", "#2e5a88", "#3d8fb8", "#7aa2f7", "#bb9af7"], good: "#9ece6a",
    },
  },
  gruvbox: {
    light: {
      bg: "#fbf1c7", fg: "#3c3836", muted: "#7c6f64", border: "#d5c4a1",
      accent: "#af3a03", card: "#f2e5bc", track: "#ebdbb2",
      cal: ["#ebdbb2", "#b8bb26", "#8ec07c", "#689d6a", "#458588"], good: "#79740e",
    },
    dark: {
      bg: "#282828", fg: "#ebdbb2", muted: "#a89984", border: "#3c3836",
      accent: "#fe8019", card: "#32302f", track: "#3c3836",
      cal: ["#3c3836", "#665c54", "#b8bb26", "#8ec07c", "#fabd2f"], good: "#b8bb26",
    },
  },
  radical: {
    light: {
      bg: "#fff7fb", fg: "#2a1a2e", muted: "#8b6a83", border: "#f0d3e3",
      accent: "#e0357a", card: "#fceef5", track: "#f6e3ee",
      cal: ["#f6e3ee", "#ffc2dd", "#ff8fbc", "#e0357a", "#9c1d63"], good: "#1a936f",
    },
    dark: {
      bg: "#14121f", fg: "#e6e1ff", muted: "#8b86a8", border: "#2a2740",
      accent: "#ff5c8a", card: "#1c1a2e", track: "#26233a",
      cal: ["#26233a", "#5a2a5e", "#b8297f", "#ff5c8a", "#ffb86c"], good: "#5ee6a8",
    },
  },
  transparent: {
    light: { ...GITHUB_LIGHT, bg: "none" },
    dark: { ...GITHUB_DARK, bg: "none" },
  },
}

function parseHex(value: string): [number, number, number] | null {
  const v = String(value).trim()
  const short = /^#([0-9a-fA-F]{3})$/.exec(v)
  if (short) {
    const [r, g, b] = [...short[1]].map(c => parseInt(c + c, 16))
    return [r, g, b]
  }
  const full = /^#([0-9a-fA-F]{6})$/.exec(v)
  if (full) {
    const n = full[1]
    return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)]
  }
  return null
}

/** 规范化为 #rrggbb；非法值返回 null */
export function normalizeHex(value: string): string | null {
  const rgb = parseHex(value)
  if (!rgb) return null
  return "#" + rgb.map(c => c.toString(16).padStart(2, "0")).join("")
}

const toHex = (rgb: number[]): string =>
  "#" + rgb.map(c => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("")

/** 线性混色：weight 是 b 的占比（0 → a，1 → b） */
function mix(a: string, b: string, weight: number): string {
  const ca = parseHex(a) ?? [0, 0, 0]
  const cb = parseHex(b) ?? [0, 0, 0]
  return toHex(ca.map((v, i) => v + (cb[i] - v) * weight))
}

function luminance(hex: string): number {
  const rgb = parseHex(hex) ?? [0, 0, 0]
  const [r, g, b] = rgb.map(c => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** 主色上的文字取黑还是白 */
function contrastFg(hex: string): string {
  return luminance(hex) > 0.45 ? "#0d1117" : "#ffffff"
}

export interface PaletteOptions {
  preset?: string
  theme?: string
  accent?: string
}

/**
 * 解析调色板。预设名或 accent 非法时抛错 —— 这两个都是用户显式写的配置，
 * 写错应当立刻知道，而不是悄悄回落成默认配色。
 */
export function resolvePalette({ preset = "github", theme = "light", accent }: PaletteOptions = {}): Palette {
  const key = String(preset).trim().toLowerCase()
  const schemes = SCHEMES[key as PresetName]
  if (!schemes) {
    throw new Error(`未知主题预设 "${preset}"（可用: ${PRESETS.join(", ")}）`)
  }
  const mode: ThemeMode = theme === "dark" ? "dark" : "light"
  const scheme = schemes[mode]

  const palette: Palette = {
    preset: key,
    mode,
    background: scheme.bg,
    fg: scheme.fg,
    muted: scheme.muted,
    border: scheme.border,
    accent: scheme.accent,
    accentFg: contrastFg(scheme.accent),
    card: scheme.card,
    track: scheme.track,
    cal: [...scheme.cal] as [string, string, string, string, string],
    good: scheme.good,
    icon: ICON_GRAY,
    customAccent: false,
  }

  if (accent !== undefined && String(accent).trim() !== "") {
    const norm = normalizeHex(accent)
    if (!norm) throw new Error(`accent 不是合法的十六进制颜色: "${accent}"（示例: #0969da）`)
    palette.accent = norm
    palette.accentFg = contrastFg(norm)
    palette.customAccent = true
    // 自定义主色：日历色阶改为「底色 → 主色」逐级加深，保持心流一致
    const floor = palette.background === "none"
      ? (mode === "dark" ? GITHUB_DARK.bg : GITHUB_LIGHT.bg)
      : palette.background
    palette.cal = [scheme.cal[0], mix(floor, norm, 0.35), mix(floor, norm, 0.55), mix(floor, norm, 0.8), norm]
  }

  return palette
}

/** style.css 占位符 → 颜色值 */
export function cssTokens(palette: Palette): Record<string, string> {
  return {
    bg: palette.background,
    fg: palette.fg,
    muted: palette.muted,
    border: palette.border,
    accent: palette.accent,
    accentFg: palette.accentFg,
    card: palette.card,
    track: palette.track,
    good: palette.good,
    icon: palette.icon,
    cal0: palette.cal[0],
    cal1: palette.cal[1],
    cal2: palette.cal[2],
    cal3: palette.cal[3],
    cal4: palette.cal[4],
  }
}

/** 把 CSS 里的 {{token}} 换成当前调色板的颜色；未知 token 原样保留 */
export function applyTokens(css: string, tokens: Record<string, string>): string {
  return css.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (match, name: string) => tokens[name] ?? match)
}
