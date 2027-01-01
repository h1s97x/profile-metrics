/**
 * CNB 插件参数解析。
 *
 * 流水线 settings 中的 key 会转为大写并加 PLUGIN_ 前缀后以环境变量注入，例如：
 *   settings.plugins         -> PLUGIN_PLUGINS
 *   settings.config_base     -> PLUGIN_CONFIG_BASE
 * 数组以英文逗号分隔，对象为 JSON 字符串。
 */

import { normalize } from "./inputs.ts"
import { DEFAULT_WIDTH, LAYOUT } from "./renderer.ts"
import type { Card, Config, LayoutSpec } from "./types.ts"

const TRUE = /^(?:true|on|yes|1)$/i
const FALSE = /^(?:false|off|no|0)$/i

const raw = (key: string): string | undefined => process.env[key] ?? undefined

export function string(key: string, fallback?: string): string | undefined {
  const value = raw(key)
  return value === undefined || value === "" ? fallback : value
}

export function number(key: string, fallback?: number): number | undefined {
  const value = raw(key)
  // 空串也要回落：Number("") 是 0，会让宽度变成 0
  if (value === undefined || value.trim() === "") return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function boolean(key: string, fallback = false): boolean {
  const value = raw(key)
  if (value === undefined || value === "") return fallback
  if (TRUE.test(value)) return true
  if (FALSE.test(value)) return false
  return fallback
}

export function array(key: string, fallback: string[] = []): string[] {
  const value = raw(key)
  if (value === undefined || value === "") return fallback
  return value.split(",").map(x => x.trim()).filter(Boolean)
}

export function object<T = Record<string, unknown>>(key: string, fallback: T = {} as T): T {
  const value = raw(key)
  if (!value) return fallback
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed && typeof parsed === "object" ? (parsed as T) : fallback
  } catch {
    return fallback
  }
}

/**
 * 全局参数不做报错，而是夹到合法区间后回落 —— 与插件参数（报错并列出全部参数）不同。
 * 理由：插件参数是用户显式指定的配置项，写错需要立刻知道；
 * 布局参数是锦上添花的微调，夹一下即可，为此中断整张卡片不值得。
 */
const clamp = (value: number | undefined, { min, max, default: fallback }: LayoutSpec): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

/**
 * 卡片名同时是输出文件名，因此不能用路径分隔符或 `.`/`..`。
 * 这里是少数会直接抛错的全局参数：写错会造成文件写到目录之外，
 * 属于「必须立刻知道」而非「夹一下就行」。
 */
const CARD_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * 解析卡片列表：`cards: a,b` 给出顺序，每张卡的插件取自 `card_<名字>_plugins`。
 *
 * 用扁平环境变量而非 JSON：CNB 的 settings 是 key→PLUGIN_* 的扁平映射，
 * 嵌套对象的序列化方式依赖平台实现，本地无法验证；扁平字符串则一定有定义。
 */
function loadCards(): Card[] {
  return array("PLUGIN_CARDS").map(name => {
    if (!CARD_NAME.test(name)) {
      throw new Error(`卡片名 "${name}" 不合法：只允许字母数字与 . _ -，且不能以符号开头（它同时用作输出文件名）`)
    }
    return { name, plugins: array(`PLUGIN_CARD_${normalize(name)}_PLUGINS`) }
  })
}

const THEMES = ["light", "dark"]

/**
 * 主题列表：`themes: light,dark` 一次产出深浅两版（README 用 <picture> 自动切）；
 * 不写 `themes` 时只产出 `theme` 指定的那一版（向后兼容）。
 */
function loadThemes(fallback: string): string[] {
  const wanted = array("PLUGIN_THEMES")
  if (!wanted.length) return [fallback]
  const list = [...new Set(wanted.map(item => item.toLowerCase()))]
  for (const item of list) {
    if (!THEMES.includes(item)) {
      throw new Error(`themes 里有不支持的主题 "${item}"（可用: ${THEMES.join(", ")}）`)
    }
  }
  return list
}

/**
 * 成品卡片所在目录的对外 raw 地址前缀（含结尾斜杠）。
 * CNB 的 README 渲染只把 <img src> 改写成绝对地址，<source srcset> 原样保留，
 * 所以 <picture> 的深色源必须自己拼绝对地址（前缀 + 卡片的文件名）。
 * 默认由 CNB_API_ENDPOINT（api.cnb.cool → cnb.cool）+ CNB_REPO_SLUG + 分支 + 输出目录推出；
 * 如果流水线会把成品挪到别的目录（如 assets/），用 PLUGIN_RAW_BASE 指过去。
 * 本地没有仓库上下文时回落为空串，此时不生成 <picture>。
 */
function rawBase(outputDir: string): string {
  const explicit = string("PLUGIN_RAW_BASE")
  if (explicit) return explicit.endsWith("/") ? explicit : `${explicit}/`
  const endpoint = process.env.CNB_API_ENDPOINT || "https://api.cnb.cool"
  const host = endpoint.replace(/^https?:\/\//, "").replace(/^api\./, "").replace(/\/.*$/, "")
  const slug = process.env.CNB_REPO_SLUG || ""
  if (!host || !slug) return ""
  const branch = process.env.CNB_BRANCH || "main"
  // 输出目录可能是绝对路径（本地调试），那种情况不带目录，只拼文件名
  const dir = outputDir.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/^\/+/, "").replace(/\/+$/, "")
  const middle = dir && !/^[A-Za-z]:\//.test(dir) ? `${dir}/` : ""
  return `https://${host}/${slug}/-/git/raw/${branch}/${middle}`
}

export function loadConfig(): Config {
  const username = string("PLUGIN_USERNAME")
    || process.env.CNB_BUILD_USER
    || process.env.CNB_REPO_SLUG?.split("/")[0]
    || ""
  const theme = string("PLUGIN_THEME", "light")!
  const outputDir = string("PLUGIN_OUTPUT_DIR", "profile-metrics")!

  return {
    username,
    // 流水线内置临时令牌，可直接调用 Open API；本地调试可走 PLUGIN_TOKEN
    token: string("PLUGIN_TOKEN") || process.env.CNB_TOKEN || "",
    // 流水线内置 CNB_API_ENDPOINT；本地调试走官方服务地址
    endpoint: process.env.CNB_API_ENDPOINT || "https://api.cnb.cool",
    template: string("PLUGIN_TEMPLATE", "classic")!,
    plugins: array("PLUGIN_PLUGINS", ["base"]),
    cards: loadCards(),
    output: string("PLUGIN_OUTPUT", "profile-metrics.svg")!,
    // 多卡片模式写入该目录，每张卡一个 <卡片名>.svg
    outputDir,
    // 并排的卡片高度不齐会让拼图参差，默认取最大值补白
    alignHeight: boolean("PLUGIN_ALIGN_HEIGHT", true),
    theme,
    preset: string("PLUGIN_PRESET", "github")!,
    accent: string("PLUGIN_ACCENT", "")!,
    themes: loadThemes(theme),
    rawBase: rawBase(outputDir),
    width: number("PLUGIN_WIDTH", DEFAULT_WIDTH)!,
    // 画布布局。此前写死在渲染器里，卡片调宽后内边距却固定，比例会失衡。
    // 取值范围与默认值由 renderer.ts 导出，配置与渲染共用同一份常量。
    padding: clamp(number("PLUGIN_PADDING"), LAYOUT.padding),
    gap: clamp(number("PLUGIN_GAP"), LAYOUT.gap),
    // 无令牌时可用 mock 数据验证渲染链路
    mock: boolean("PLUGIN_MOCK", false),
    timeout: number("PLUGIN_TIMEOUT", 15000)!,
  }
}
