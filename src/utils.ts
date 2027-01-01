/**
 * 通用工具。
 */

/**
 * 数字缩写：与上游 lowlighter/metrics 的 `format(n)` 同一套规则 ——
 * b / m / k 三档（单位小写），数值保留两位小数后截到 4 个字符，再剥掉结尾的 `.0`。
 *
 * 例：1234 → `1.23k`、31800 → `31.8k`、7100 → `7.10k`、229000 → `229k`、1000 → `1k`。
 * 注意它**不去尾零**（`1.50k` 就是 `1.50k`），也不四舍五入到整数（`123456` → `123k`）——
 * 这是上游的取舍：数值部分最多 4 个字符，卡片上数字宽度可预期。
 */
export function formatNumber(value: unknown): string {
  const n = Number(value)
  if (!Number.isFinite(n)) return "?"
  for (const [unit, base] of [["b", 1e9], ["m", 1e6], ["k", 1e3]] as const) {
    if (n / base >= 1) return `${(n / base).toFixed(2).slice(0, 4).replace(/[.]0*$/, "")}${unit}`
  }
  return String(n)
}

/**
 * 百分比：与上游 `format.percentage` 同一套规则 —— 两位小数、去掉小数末尾的 0、去掉孤立小数点。
 * 入参已经是 0–100 的百分数（上游的 `rescale` 在这里不需要：插件数据自带百分比）。
 * 例：40 → `40%`、12.5 → `12.5%`、7.1 → `7.1%`、33.333 → `33.33%`。
 */
export function formatPercent(value: unknown): string {
  const n = Number(value)
  if (!Number.isFinite(n)) return "?"
  return `${n.toFixed(2).replace(/(?<=[.])(?<decimal>[1-9]*)0+$/, "$<decimal>").replace(/[.]$/, "")}%`
}

/** 日期：与上游 `format.date({ date: true })` 同一套规则 —— en-GB 的 `1 Jan 2027`，按 UTC 取值 */
const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })

export function formatDate(value: string | number | Date | null | undefined): string {
  const date = value ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) return ""
  return DATE_FORMAT.format(date)
}

/** 内联图片体积上限，超过则回退占位图，避免 SVG 过大 */
const MAX_INLINE_BYTES = 256 * 1024

/** 灰底占位头像，避免外链失效或返回非图片内容时破图 */
export const PLACEHOLDER = "data:image/svg+xml;base64,"
  + Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96">`
    + `<rect width="96" height="96" fill="#e6e8eb"/>`
    + `<circle cx="48" cy="36" r="16" fill="#b8bfc6"/>`
    + `<path d="M16 96c0-18 14-30 32-30s32 12 32 30z" fill="#b8bfc6"/>`
    + `</svg>`,
  ).toString("base64")

/**
 * 将远程图片转为 base64 data URI，避免 SVG 外链失效与跨域问题。
 * 非图片响应、超限或请求失败时回退占位图，绝不把 HTML 错误页内联进来。
 */
export async function toDataUri(
  url: string | null | undefined,
  { timeout = 10000, headers = {} }: { timeout?: number; headers?: Record<string, string> } = {},
): Promise<string> {
  if (!url) return PLACEHOLDER
  if (url.startsWith("data:")) return url
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeout), headers })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)

    const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() || ""
    if (!type.startsWith("image/")) throw new Error(`非图片响应: ${type || "unknown content-type"}`)

    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.byteLength > MAX_INLINE_BYTES) throw new Error(`图片过大: ${buffer.byteLength} bytes`)

    return `data:${type};base64,${buffer.toString("base64")}`
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[profile-metrics] 头像内联失败，使用占位图: ${url} (${message})`)
    return PLACEHOLDER
  }
}

/** 合法 CSS 颜色：#rgb / #rgba / #rrggbb / #rrggbbaa */
const COLOR_PATTERN = /^#[0-9a-fA-F]{3,8}$/

/**
 * 校验颜色值，非法时回退默认色。
 *
 * 为什么需要单独校验：语言色来自 API，会被插进 `style="background:..."` 属性。
 * EJS 的 `<%= %>` 只做 HTML 转义，在 style 属性上下文里**不足以**阻止 CSS 注入 ——
 * 形如 `red;background:url(https://evil/x)` 的值转义后依然是合法的属性内容。
 * 用白名单从源头收窄，比事后转义更可靠。
 */
export function safeColor(value: unknown, fallback = "#8b949e"): string {
  if (typeof value !== "string") return fallback
  const trimmed = value.trim()
  return COLOR_PATTERN.test(trimmed) ? trimmed : fallback
}

/** 去除空项 */
export function compact<T>(list: readonly T[]): Array<NonNullable<T>> {
  return list.filter(Boolean) as Array<NonNullable<T>>
}
