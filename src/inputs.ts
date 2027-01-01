/**
 * 插件参数解析。
 *
 * 每个插件用 `inputs` 自描述参数，框架按 `PLUGIN_<插件名>_<参数名>` 读取环境变量。
 * 例如 base 插件声明 `inline_avatar`，则读取 `PLUGIN_BASE_INLINE_AVATAR`。
 *
 * 这是借鉴 lowlighter/metrics 的 metadata.yml（单一事实来源，一处声明驱动
 * action.yml / 运行时解析 / Web 表单 / README / 校验五处产物）。
 * 差异：上游用 YAML 是因为要在构建期生成静态 action.yml；
 * 我们是 Docker 插件，参数直接由环境变量注入，没有静态声明文件的需求，
 * 因此用 TS 对象，省掉构建步骤和 js-yaml 依赖。
 */

import type { InputSpec, Inputs } from "./types.ts"

const TRUE = /^(?:true|on|yes|1)$/i
const FALSE = /^(?:false|off|no|0)$/i

/** 环境变量名只保留字母数字，其余归一为下划线 */
export const normalize = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, "_")

/** 声明了 inputs 的插件（用于参数解析与提示） */
export interface InputDeclaringPlugin {
  name: string
  inputs?: Inputs
}

function coerce(raw: string, spec: InputSpec, key: string): unknown {
  switch (spec.type) {
    case "number": {
      const value = Number(raw)
      if (!Number.isFinite(value)) throw new Error(`${key} 需要数字，收到 "${raw}"`)
      return value
    }
    case "boolean": {
      if (TRUE.test(raw)) return true
      if (FALSE.test(raw)) return false
      throw new Error(`${key} 需要布尔值，收到 "${raw}"`)
    }
    case "array":
      return raw.split(",").map(x => x.trim()).filter(Boolean)
    default:
      return raw
  }
}

function validate(value: unknown, spec: InputSpec, key: string): void {
  if (value === undefined || value === null) return

  // array 的 values 表示「每个可选元素」，而非「整个数组的取值」——
  // 后者的语义是 values.includes(数组)，永远为 false。
  // sections 这类多选枚举正是这个场景。
  if (Array.isArray(value) && spec.values?.length) {
    for (const item of value) {
      if (!spec.values.includes(item as string)) {
        throw new Error(`${key} 含有无效项: "${item}"（可选: ${spec.values.join(", ")}）`)
      }
    }
    return
  }

  if (spec.values?.length && !spec.values.includes(value as string)) {
    throw new Error(`${key} 取值无效: "${value}"（可选: ${spec.values.join(", ")}）`)
  }
  if (typeof value === "number") {
    if (spec.min !== undefined && value < spec.min) throw new Error(`${key} 不能小于 ${spec.min}`)
    if (spec.max !== undefined && value > spec.max) throw new Error(`${key} 不能大于 ${spec.max}`)
  }
}

/**
 * 解析某个插件的参数。
 * @param plugin 插件模块（含 name 与可选 inputs）
 * @param env 环境变量，默认 process.env
 */
export function pluginOptions(
  plugin: InputDeclaringPlugin,
  env: Record<string, string | undefined> = process.env,
): Record<string, any> {
  const declared = plugin.inputs ?? {}
  const prefix = `PLUGIN_${normalize(plugin.name)}_`
  const options: Record<string, unknown> = {}
  const seen = new Set<string>()

  for (const [name, spec] of Object.entries(declared)) {
    const envKey = prefix + normalize(name)
    seen.add(envKey)
    const raw = env[envKey]
    const key = `${plugin.name}.${name}`

    const value = (raw === undefined || raw === "") ? spec.default : coerce(raw, spec, key)
    validate(value, spec, key)
    options[name] = value
  }

  // 拼写错误提示：插件命名空间下出现未声明的参数
  const unexpected = Object.keys(env).filter(key => key.startsWith(prefix) && !seen.has(key))
  if (unexpected.length) {
    console.warn(`[profile-metrics] 插件 ${plugin.name} 收到未声明的参数，已忽略: ${unexpected.join(", ")}`)
    console.warn(`[profile-metrics] 插件 ${plugin.name} 支持: ${Object.keys(declared).map(n => prefix + normalize(n)).join(", ") || "（无）"}`)
  }

  return options
}

/**
 * 构造某张卡片的参数视图：`PLUGIN_CARD_<卡片>_<插件>_<参数>` 覆盖 `PLUGIN_<插件>_<参数>`。
 *
 * 返回的是 env 的副本（把卡片前缀剥掉后叠加到全局同名参数上），而非 Proxy ——
 * pluginOptions 会扫描 `Object.keys(env)` 找该插件命名空间下的拼写错误，
 * 副本上 `PLUGIN_CARD_X_CALENDAR_*` 不以 `PLUGIN_CALENDAR_` 开头，不会产生误报。
 *
 * 覆盖优先级：卡片 > 全局 > inputs 默认值。空串视为「未设置」，不覆盖。
 */
export function cardEnv(cardName: string, env: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  const prefix = `PLUGIN_CARD_${normalize(cardName)}_`
  const layered: Record<string, string | undefined> = { ...env }

  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith(prefix)) continue
    if (value === undefined || value === "") continue
    layered["PLUGIN_" + key.slice(prefix.length)] = value
  }

  return layered
}

/** 列出插件支持的参数（用于错误信息） */
export function describeInputs(plugin: InputDeclaringPlugin): string[] {
  const prefix = `PLUGIN_${normalize(plugin.name)}_`
  return Object.entries(plugin.inputs ?? {}).map(([name, spec]) =>
    `${prefix}${normalize(name)} (${spec.type ?? "string"}, 默认: ${JSON.stringify(spec.default)})`)
}
