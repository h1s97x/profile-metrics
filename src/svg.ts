/**
 * 纯 SVG 渲染工具：classic 模板的各 partial 与外围骨架共用。
 *
 * 模板由 HTML(<foreignObject>) 改为纯 SVG 图元后，文字不再有浏览器排版兜底：
 * 没有 CSS 盒模型、没有自动换行，所有坐标、截断、居中都要自己算。
 * 把最常用的几件事（转义、字宽估算、截断、图标、标题行）收在这里，
 * partial 只描述「第几行、写什么、什么颜色」，不再各抄一份坐标计算。
 *
 * 约定：
 *   - 颜色参数叫 tone：命名色（fg / muted / accent / accent-fg）输出成 class，
 *     由渲染器按主题预设替换 style.css 里的 {{token}}；#hex 直接输出成属性。
 *   - 所有用户可控字符串都经过 escapeXml（partial 里用 <%- 输出本模块的返回值）。
 *   - 不用 DOM、不引入依赖，Node 端同步执行。
 */

import { formatNumber } from "./utils.ts"

export { PLACEHOLDER as PLACEHOLDER_AVATAR } from "./utils.ts"

/** 自然语言单位缩写（15.9k / 1.2M），模板里统一用它格式化裸数字 */
export function compact(value: unknown): string {
  return formatNumber(value)
}

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

export type Tone = "fg" | "muted" | "accent" | "accent-fg" | string

/** 去掉浮点尾巴：坐标保留两位小数，避免 0.30000000000000004 这类噪声 */
export function num(value: number): string {
  return String(Math.round(value * 100) / 100)
}

export function escapeXml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** 估算字符串在给定字号下的宽度（px）。纯估算，用于截断与对齐 */
export function textWidth(text: string, size: number): number {
  let units = 0
  for (const ch of String(text)) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0x2e80) units += 1 // 中日韩 / 全角
    else if (ch === " ") units += 0.3
    else if ("iljI.,:;'|!`".includes(ch)) units += 0.3
    else if (ch === "·") units += 0.45
    else if ("mwMW★⑂…".includes(ch)) units += 0.9
    else if (code >= 65 && code <= 90) units += 0.68 // 大写
    else if (code >= 48 && code <= 57) units += 0.58 // 数字
    else units += 0.54
  }
  return units * size
}

/** 超宽则截断并加省略号；放得下原样返回 */
export function fitText(text: unknown, maxWidth: number, size: number, ellipsis = "…"): string {
  const value = String(text ?? "")
  if (maxWidth <= 0) return ""
  if (textWidth(value, size) <= maxWidth) return value
  const suffixW = textWidth(ellipsis, size)
  let out = ""
  for (const ch of value) {
    if (textWidth(out + ch, size) + suffixW > maxWidth) break
    out += ch
  }
  return out + ellipsis
}

/**
 * 自动换行（最多 maxLines 行，超出部分并入末行并加省略号）。
 * 断行规则：空格、连字符后可断；CJK 字符之间处处可断。
 */
export function wrapText(text: unknown, maxWidth: number, size: number, maxLines = 2): string[] {
  const value = String(text ?? "").trim()
  if (!value || maxWidth <= 0 || maxLines <= 0) return []

  // 切分为可断行单元：空白、单个 CJK 字符、连续非 CJK 词
  const tokens = value.match(/\s+|[\u2e80-\u{10ffff}]|[^\s\u2e80-\u{10ffff}]+/gu) ?? []
  const lines: string[] = []
  let current = ""

  const push = (): void => {
    if (current.trim()) lines.push(current.trim())
    current = ""
  }

  for (const token of tokens) {
    if (/^\s+$/.test(token)) {
      if (current) current += " "
      continue
    }
    if (textWidth((current + token).trim(), size) <= maxWidth) {
      current += token
      continue
    }
    push()
    // 单元本身超宽（长路径、长英文串）：按字符硬切
    if (textWidth(token, size) > maxWidth) {
      let piece = ""
      for (const ch of token) {
        if (textWidth(piece + ch, size) > maxWidth) {
          lines.push(piece)
          piece = ch
        } else {
          piece += ch
        }
      }
      current = piece
    } else {
      current = token
    }
  }
  push()

  if (lines.length <= maxLines) return lines
  const kept = lines.slice(0, maxLines)
  kept[maxLines - 1] = fitText(kept[maxLines - 1] + "…", maxWidth, size)
  return kept
}

/** 头像缺失时的首字母 monogram：多词取前两词首字母，单词取前两字符 */
export function initials(name: unknown, fallback: unknown = ""): string {
  const source = String(name ?? "").trim() || String(fallback ?? "").trim()
  if (!source) return "?"
  const words = source.split(/[\s._-]+/).filter(Boolean)
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase()
  return [...words[0]].slice(0, 2).join("").toUpperCase()
}

const toneClass = (tone: Tone | undefined, prefix: string): string =>
  tone && !HEX.test(tone) ? `cm-${prefix}${tone}` : ""

const toneAttr = (attr: "fill" | "stroke", tone: Tone | undefined, prefix = ""): string =>
  tone && HEX.test(tone) ? ` ${attr}="${tone}"` : ""

const classAttr = (classes: Array<string | undefined | false>): string => {
  const value = classes.filter(Boolean).join(" ")
  return value ? ` class="${value}"` : ""
}

/** fill="none" 是显式的无填充，必须写成属性；其余非 HEX 值才落到主题 class */
const isNoneTone = (tone: Tone | undefined): boolean => !tone || tone === "none"
const fillAttr = (tone: Tone | undefined): string => {
  if (isNoneTone(tone)) return `fill="none"`
  return HEX.test(tone as string) ? `fill="${tone}"` : ""
}
const fillClass = (tone: Tone | undefined, prefix = ""): string =>
  tone && tone !== "none" && !HEX.test(tone) ? `cm-${prefix}${tone}` : ""
const strokeAttr = (tone: Tone | undefined, prefix = ""): string =>
  tone && tone !== "none" && HEX.test(tone) ? ` stroke="${tone}"` : ""
const strokeClass = (tone: Tone | undefined, prefix: string): string[] =>
  tone && tone !== "none" && !HEX.test(tone) ? [`cm-s-${prefix}${tone}`] : []

export interface TextOptions {
  x: number
  y: number
  size?: number
  weight?: number
  tone?: Tone
  anchor?: "start" | "middle" | "end"
  opacity?: number
  cls?: string
  /** 不做 XML 转义（仅用于拼接已是本模块输出的原始标记，一般不用） */
  raw?: boolean
}

/** 一行文字。y 是基线坐标 */
export function text(content: unknown, o: TextOptions): string {
  const size = o.size ?? 11
  const attrs = [
    `x="${num(o.x)}"`,
    `y="${num(o.y)}"`,
    `font-size="${num(size)}"`,
    o.weight ? `font-weight="${o.weight}"` : "",
    o.anchor ? `text-anchor="${o.anchor}"` : "",
    o.opacity !== undefined ? `opacity="${num(o.opacity)}"` : "",
  ].filter(Boolean).join(" ")
  const cls = classAttr([toneClass(o.tone, ""), o.cls])
  const fill = toneAttr("fill", o.tone)
  return `<text${cls}${fill} ${attrs}>${o.raw ? String(content ?? "") : escapeXml(content)}</text>`
}

export interface RectOptions {
  x: number
  y: number
  width: number
  height: number
  rx?: number
  fill?: Tone
  stroke?: Tone
  strokeWidth?: number
  opacity?: number
  cls?: string
}

export function rect(o: RectOptions): string {
  const attrs = [
    `x="${num(o.x)}"`, `y="${num(o.y)}"`,
    `width="${num(Math.max(0, o.width))}"`, `height="${num(Math.max(0, o.height))}"`,
    o.rx !== undefined ? `rx="${num(o.rx)}"` : "",
    fillAttr(o.fill),
    strokeAttr(o.stroke),
    o.strokeWidth !== undefined ? `stroke-width="${num(o.strokeWidth)}"` : "",
    o.opacity !== undefined ? `opacity="${num(o.opacity)}"` : "",
  ].filter(Boolean).join(" ")
  const cls = classAttr([
    fillClass(o.fill),
    ...strokeClass(o.stroke, ""),
    o.cls,
  ])
  return `<rect${cls} ${attrs}/>`
}

export interface CircleOptions {
  fill?: Tone
  stroke?: Tone
  strokeWidth?: number
  opacity?: number
  cls?: string
}

export function circle(cx: number, cy: number, r: number, o: CircleOptions = {}): string {
  const attrs = [
    `cx="${num(cx)}"`, `cy="${num(cy)}"`, `r="${num(r)}"`,
    fillAttr(o.fill),
    strokeAttr(o.stroke),
    o.strokeWidth !== undefined ? `stroke-width="${num(o.strokeWidth)}"` : "",
    o.opacity !== undefined ? `opacity="${num(o.opacity)}"` : "",
  ].filter(Boolean).join(" ")
  const cls = classAttr([
    fillClass(o.fill),
    ...strokeClass(o.stroke, ""),
    o.cls,
  ])
  return `<circle${cls} ${attrs}/>`
}

export interface LineOptions {
  stroke?: Tone
  strokeWidth?: number
  opacity?: number
  cls?: string
}

export function line(x1: number, y1: number, x2: number, y2: number, o: LineOptions = {}): string {
  const tone = o.stroke ?? "border"
  const attrs = [
    `x1="${num(x1)}"`, `y1="${num(y1)}"`, `x2="${num(x2)}"`, `y2="${num(y2)}"`,
    HEX.test(tone) ? `stroke="${tone}"` : "",
    `stroke-width="${num(o.strokeWidth ?? 1)}"`,
    o.opacity !== undefined ? `opacity="${num(o.opacity)}"` : "",
  ].filter(Boolean).join(" ")
  const cls = classAttr([HEX.test(tone) ? "" : `cm-s-${tone}`, o.cls])
  return `<line${cls} ${attrs}/>`
}

/** 图标本体（24×24 viewBox 内的图元）。字形取自 Feather Icons，steam 为 Brand 实心字形 */
const ICONS: Record<string, string> = {
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />',
  layers: '<polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 12 12 17 22 12" /><polyline points="2 17 12 22 22 17" />',
  activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />',
  bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />',
  clock: '<circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />',
  package: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />',
  "git-commit": '<circle cx="12" cy="12" r="4" /><line x1="2" y1="12" x2="8" y2="12" /><line x1="16" y1="12" x2="22" y2="12" />',
  "git-pull-request": '<circle cx="18" cy="18" r="3" /><circle cx="6" cy="6" r="3" /><path d="M13 6h3a2 2 0 0 1 2 2v7" /><line x1="6" y1="9" x2="6" y2="21" />',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />',
  award: '<circle cx="12" cy="8" r="7" /><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88" />',
  trending: '<polyline points="23 6 13.5 15.5 8.5 10.5 1 18" /><polyline points="17 6 23 6 23 12" />',
  gamepad: '<line x1="6" x2="10" y1="11" y2="11" /><line x1="8" x2="8" y1="9" y2="13" /><line x1="15" x2="15.01" y1="12" y2="12" /><line x1="18" x2="18.01" y1="10" y2="10" /><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z" />',
  tag: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" />',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />',
  "git-branch": '<line x1="6" y1="3" x2="6" y2="15" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" />',
  "message-square": '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />',
  check: '<polyline points="20 6 9 17 4 12" />',
  code: '<polyline points="16 18 22 12 16 6" /><polyline points="8 6 2 12 8 18" />',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />',
  "alert-circle": '<circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />',
  steam: '<g transform="scale(1.5)" fill="currentColor" stroke="none"><path fill-rule="evenodd" d="M3.267 1.457c.3.286.312.76.026 1.06A6.475 6.475 0 001.5 7a6.472 6.472 0 001.793 4.483.75.75 0 01-1.086 1.034A8.89 8.89 0 01.276-.304l.569-.49-.569.49A7.971 7.971 0 010 7c0-2.139.84-4.083 2.207-5.517a.75.75 0 011.06-.026zm9.466 0a.75.75 0 011.06.026A7.975 7.975 0 0116 7c0 2.139-.84 4.083-2.207 5.517a.75.75 0 11-1.086-1.034A6.475 6.475 0 0014.5 7a6.475 6.475 0 00-1.793-4.483.75.75 0 01.026-1.06zM8.75 8.582a1.75 1.75 0 10-1.5 0v5.668a.75.75 0 001.5 0V8.582zM5.331 4.736a.75.75 0 10-1.143-.972A4.983 4.983 0 003 7c0 1.227.443 2.352 1.177 3.222a.75.75 0 001.146-.967A3.483 3.483 0 014.5 7c0-.864.312-1.654.831-2.264zm6.492-.958a.75.75 0 00-1.146.967c.514.61.823 1.395.823 2.255 0 .86-.31 1.646-.823 2.255a.75.75 0 101.146.967A4.983 4.983 0 0013 7a4.983 4.983 0 00-1.177-3.222z" /></g>',
}

export interface IconOptions {
  x: number
  y: number
  size?: number
  tone?: Tone
}

/** 嵌套 <svg> 图标（不放 <use>/<symbol>：多卡拼图里同一页会有多个 SVG，id 容易撞） */
export function icon(name: string, o: IconOptions): string {
  const shapes = ICONS[name]
  if (!shapes) return ""
  const size = o.size ?? 16
  const tone = o.tone ?? "icon"
  const cls = toneClass(tone, "c-")
  const stroke = HEX.test(tone) ? ` stroke="${tone}"` : ""
  return `<svg x="${num(o.x)}" y="${num(o.y)}" width="${num(size)}" height="${num(size)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${cls ? ` class="${cls}"` : ""}${stroke}>${shapes}</svg>`
}

/** 区块标题行：左侧 16px 灰色图标 + 16px 主色标题，右侧 12px 关键指标（数字主色、单位灰色） */
export interface HeadOptions {
  icon: string
  title: string
  metric?: string
  left?: number
  right: number
  top?: number
  height?: number
  iconSize?: number
  titleSize?: number
}

const METRIC_VALUE = /^[\d.,]+[kMB]?$/

export function head(o: HeadOptions): string {
  const left = o.left ?? 8
  const top = o.top ?? 8
  const h = o.height ?? 24
  const iconSize = o.iconSize ?? 16
  const titleSize = o.titleSize ?? 16
  const baseline = top + h / 2 + titleSize * 0.36
  const parts: string[] = []

  const titleX = left + iconSize + 6
  parts.push(icon(o.icon, { x: left, y: top + (h - iconSize) / 2, size: iconSize, tone: "icon" }))

  const reserve = o.metric ? 98 : 0
  const title = fitText(o.title, o.right - titleX - reserve, titleSize)
  parts.push(text(title, { x: titleX, y: baseline, size: titleSize, weight: 600, tone: "accent" }))

  if (o.metric) {
    const avail = o.right - (titleX + textWidth(title, titleSize)) - 10
    if (avail > 28) {
      const [first, ...rest] = String(o.metric).trim().split(/\s+/)
      const unit = rest.join(" ")
      if (unit && METRIC_VALUE.test(first)) {
        const unitText = fitText(unit, avail - 28, 12)
        const unitW = textWidth(unitText, 12)
        const value = fitText(first, avail - unitW - 4, 12)
        parts.push(text(unitText, { x: o.right, y: baseline, size: 12, tone: "muted", anchor: "end" }))
        parts.push(text(value, { x: o.right - unitW - 4, y: baseline, size: 12, weight: 600, tone: "accent", anchor: "end", cls: "cm-num" }))
      } else {
        parts.push(text(fitText(o.metric, avail, 12), { x: o.right, y: baseline, size: 12, tone: "muted", anchor: "end" }))
      }
    }
  }
  return parts.join("")
}

/** 正文区域起点：标题行 24px + 上边距 8px */
export const BODY_TOP = 32
/** 列表行节距：行高 24 + 行距 2 */
export const ROW_PITCH = 26
/** 第 index 行的垂直中心 */
export function rowCenter(index: number, top = BODY_TOP): number {
  return top + index * ROW_PITCH + 12
}
/** 第 index 行、给定字号下的文字基线 */
export function rowBaseline(index: number, size = 14, top = BODY_TOP): number {
  return rowCenter(index, top) + size * 0.36
}
/** 在 [top, top+height] 范围内垂直居中时的文字基线 */
export function mid(top: number, height: number, size: number): number {
  return top + height / 2 + size * 0.36
}

/** 胶囊标签（语言、license、mutual 之类）。返回宽度以便调用方继续排布 */
export interface PillResult {
  svg: string
  width: number
}
export function pill(content: unknown, o: { x: number; y: number; size?: number; tone?: Tone; anchor?: "start" | "middle" | "end"; stroke?: Tone }): PillResult {
  const size = o.size ?? 11
  const label = String(content ?? "")
  const pad = 7
  const width = textWidth(label, size) + pad * 2
  const height = size + 6
  const x = o.anchor === "end" ? o.x - width : o.anchor === "middle" ? o.x - width / 2 : o.x
  const y = o.y
  const svg = rect({ x, y, width, height, rx: height / 2, fill: "none", stroke: o.stroke ?? "border", strokeWidth: 1 })
    + text(label, { x: x + width / 2, y: mid(y, height, size), size, tone: o.tone ?? "muted", anchor: "middle" })
  return { svg, width }
}

export interface StackLine {
  text: string
  size: number
  weight?: number
  tone?: Tone
  maxLines?: number
  /** 覆盖默认可用宽度（例如给右侧徽标让位） */
  width?: number
  /** 紧跟在该行文字后的胶囊标签文字 */
  badge?: string
}

/**
 * 多行文字块（base 的身份区）：按行宽换行/截断，整体在 [top, top+height] 内垂直居中。
 */
export function stackLines(lines: StackLine[], o: { x: number; top: number; height: number; width: number }): string {
  const rows: Array<{ text: string; size: number; weight?: number; tone?: Tone; badge?: string }> = []
  for (const item of lines) {
    const width = item.width ?? o.width
    const wrapped = wrapText(item.text, width, item.size, item.maxLines ?? 1)
    wrapped.forEach((content, index) => {
      rows.push({
        text: content,
        size: item.size,
        weight: item.weight,
        tone: item.tone,
        badge: index === wrapped.length - 1 ? item.badge : undefined,
      })
    })
  }
  if (!rows.length) return ""

  const rowGap = 2
  const heights = rows.map(row => row.size * 1.3)
  const total = heights.reduce((sum, h) => sum + h, 0) + rowGap * (rows.length - 1)
  let cursor = o.top + Math.max(0, (o.height - total) / 2)
  const parts: string[] = []

  rows.forEach((row, index) => {
    const h = heights[index]
    const baseline = cursor + h / 2 + row.size * 0.36
    parts.push(text(row.text, { x: o.x, y: baseline, size: row.size, weight: row.weight, tone: row.tone }))
    if (row.badge) {
      const textW = textWidth(row.text, row.size)
      const badgeSize = 10
      const badgeH = 15
      const badgeW = textWidth(row.badge, badgeSize) + 14
      const bx = o.x + textW + 8
      const by = baseline - row.size * 0.34 - badgeH / 2
      parts.push(rect({ x: bx, y: by, width: badgeW, height: badgeH, rx: 7.5, fill: "none", stroke: "accent", strokeWidth: 1 }))
      parts.push(text(row.badge, { x: bx + badgeW / 2, y: mid(by, badgeH, badgeSize), size: badgeSize, tone: "accent", anchor: "middle" }))
    }
    cursor += h + rowGap
  })

  return parts.join("")
}

export interface PathOptions {
  fill?: Tone
  stroke?: Tone
  strokeWidth?: number
  opacity?: number
  cls?: string
}

/** 任意路径（奖牌绶带之类没有现成图元的图形） */
export function path(d: string, o: PathOptions = {}): string {
  const attrs = [
    `d="${d}"`,
    fillAttr(o.fill),
    strokeAttr(o.stroke),
    o.strokeWidth !== undefined ? `stroke-width="${num(o.strokeWidth)}"` : "",
    o.opacity !== undefined ? `opacity="${num(o.opacity)}"` : "",
  ].filter(Boolean).join(" ")
  const cls = classAttr([
    fillClass(o.fill),
    ...strokeClass(o.stroke, ""),
    o.cls,
  ])
  return `<path${cls} ${attrs}/>`
}

export interface MetaEntry {
  /** 16px 灰色图标名（可省略：纯文字项） */
  icon?: string
  text: string
}

/**
 * 一行元数据：16px 灰图标 + 12px 灰色文字，项间距 12。
 * anchor="end" 时以 o.x 为右边界整体右对齐，返回实际宽度以便左簇避让。
 */
export function metaRun(
  items: MetaEntry[],
  o: { x: number; y: number; anchor?: "start" | "end"; size?: number },
): { svg: string; width: number } {
  const size = o.size ?? 12
  const list = items.filter(item => item.text !== "" && item.text !== undefined)
  if (!list.length) return { svg: "", width: 0 }
  const iconSize = 16
  const gap = 12
  const iconGap = 4
  const widths = list.map(item => (item.icon ? iconSize + iconGap : 0) + textWidth(item.text, size))
  const total = widths.reduce((sum, w) => sum + w, 0) + gap * (list.length - 1)
  let cursor = o.anchor === "end" ? o.x - total : o.x
  const baseline = o.y + iconSize / 2 + size * 0.36
  const parts: string[] = []
  list.forEach((item, index) => {
    if (item.icon) {
      parts.push(icon(item.icon, { x: cursor, y: o.y, size: iconSize, tone: "icon" }))
      cursor += iconSize + iconGap
    }
    parts.push(text(item.text, { x: cursor, y: baseline, size, tone: "muted" }))
    cursor += textWidth(item.text, size) + gap
  })
  return { svg: parts.join(""), width: total }
}
