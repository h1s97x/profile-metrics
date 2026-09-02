/**
 * CNB 插件参数解析。
 *
 * 流水线 settings 中的 key 会转为大写并加 PLUGIN_ 前缀后以环境变量注入，例如：
 *   settings.plugins         -> PLUGIN_PLUGINS
 *   settings.config_base     -> PLUGIN_CONFIG_BASE
 * 数组以英文逗号分隔，对象为 JSON 字符串。
 */

const TRUE = /^(?:true|on|yes|1)$/i
const FALSE = /^(?:false|off|no|0)$/i

const raw = key => process.env[key] ?? undefined

export function string(key, fallback = undefined) {
  const value = raw(key)
  return value === undefined || value === "" ? fallback : value
}

export function number(key, fallback = undefined) {
  const value = raw(key)
  // 空串也要回落：Number("") 是 0，会让宽度变成 0
  if (value === undefined || value.trim() === "") return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function boolean(key, fallback = false) {
  const value = raw(key)
  if (value === undefined || value === "") return fallback
  if (TRUE.test(value)) return true
  if (FALSE.test(value)) return false
  return fallback
}

export function array(key, fallback = []) {
  const value = raw(key)
  if (value === undefined || value === "") return fallback
  return value.split(",").map(x => x.trim()).filter(Boolean)
}

export function object(key, fallback = {}) {
  const value = raw(key)
  if (!value) return fallback
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === "object" ? parsed : fallback
  } catch {
    return fallback
  }
}

export function loadConfig() {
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
    template: string("PLUGIN_TEMPLATE", "classic"),
    plugins: array("PLUGIN_PLUGINS", ["base"]),
    output: string("PLUGIN_OUTPUT", "metrics.svg"),
    theme: string("PLUGIN_THEME", "light"),
    width: number("PLUGIN_WIDTH", 480),
    // 无令牌时可用 mock 数据验证渲染链路
    mock: boolean("PLUGIN_MOCK", false),
    timeout: number("PLUGIN_TIMEOUT", 15000),
  }
}
