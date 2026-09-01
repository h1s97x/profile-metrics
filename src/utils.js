/**
 * 通用工具。
 */

/** 数字缩写：1234 -> 1.2k */
export function formatNumber(value, digits = 1) {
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

function trimZeros(text) {
  return text.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1")
}

/** YYYY-MM-DD */
export function formatDate(value) {
  const date = value ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) return ""
  return date.toISOString().slice(0, 10)
}

/** 内联图片体积上限，超过则回退占位图，避免 SVG 过大 */
const MAX_INLINE_BYTES = 256 * 1024

/** 灰底占位头像，避免外链失效或返回非图片内容时破图 */
const PLACEHOLDER = "data:image/svg+xml;base64,"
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
export async function toDataUri(url, { timeout = 10000, headers = {} } = {}) {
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
    console.warn(`[metrics] 头像内联失败，使用占位图: ${url} (${error.message})`)
    return PLACEHOLDER
  }
}

/** 去除空项 */
export function compact(list) {
  return list.filter(Boolean)
}
