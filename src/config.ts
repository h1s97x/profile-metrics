/**
 * CNB 插件参数解析。
 *
 * 流水线 settings 中的 key 会转为大写并加 PLUGIN_ 前缀后以环境变量注入，例如：
 *   settings.plugins         -> PLUGIN_PLUGINS
 *   settings.config_base     -> PLUGIN_CONFIG_BASE
 * 数组以英文逗号分隔，对象为 JSON 字符串。
 */

import { LAYOUT } from "./renderer.ts"
import type { Config, LayoutSpec } from "./types.ts"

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

export function loadConfig(): Config {
  const username = string("PLUGIN_USERNAME")
    || process.env.CNB_BUILD_USER
    || process.env.CNB_REPO_SLUG?.split("/")[0]
    || ""

  return {
    username,
    // 流水线内置临时令牌，可直接调用 Open API；本地调试可走 PLUGIN_TOKEN
    token: string("PLUGIN_TOKEN") || process.env.CNB_TOKEN || "",
    // 流水线内置 CNB_API_ENDPOINT；本地调试走官方服务地址
    endpoint: process.env.CNB_API_ENDPOINT || "https://api.cnb.cool",
    template: string("PLUGIN_TEMPLATE", "classic")!,
    plugins: array("PLUGIN_PLUGINS", ["base"]),
    output: string("PLUGIN_OUTPUT", "cnb-metrics.svg")!,
    theme: string("PLUGIN_THEME", "light")!,
    width: number("PLUGIN_WIDTH", 480)!,
    // 画布布局。此前写死在渲染器里，卡片调宽后内边距却固定，比例会失衡。
    // 取值范围与默认值由 renderer.ts 导出，配置与渲染共用同一份常量。
    padding: clamp(number("PLUGIN_PADDING"), LAYOUT.padding),
    gap: clamp(number("PLUGIN_GAP"), LAYOUT.gap),
    // 无令牌时可用 mock 数据验证渲染链路
    mock: boolean("PLUGIN_MOCK", false),
    timeout: number("PLUGIN_TIMEOUT", 15000)!,
  }
}
