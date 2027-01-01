/**
 * 通用工具。
 */

/** 数字缩写：1234 -> 1.2k */
export function formatNumber(value: unknown, digits = 1): string {
  const n = Number(value)
  if (!Number.isFinite(n)) return "?"
  if (Math.abs(n) < 1000) return String(n)
  const units = ["k", "M", "B"]
  let unit = -1
  let scaled = n
  while (Math.abs(scaled) >= 1000 && unit < units.length - 1) {
    scaled /= 1000
    unit++
  }
  return `${trimZeros(scaled.toFixed(digits))}${units[unit]}`
}

function trimZeros(text: string): string {
  return text.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1")
}

/** YYYY-MM-DD */
export function formatDate(value: string | number | Date | null | undefined): string {
  const date = value ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) return ""
  return date.toISOString().slice(0, 10)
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
