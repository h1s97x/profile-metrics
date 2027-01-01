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

import { ICONS } from "./icons.ts"
import { outputPx } from "./layout.ts"
import type { RepoRow } from "./types.ts"
import { formatNumber, formatPercent } from "./utils.ts"

export { PLACEHOLDER as PLACEHOLDER_AVATAR } from "./utils.ts"

/** 自然语言单位缩写（15.9k / 1.23k），模板里统一用它格式化裸数字 */
export function compact(value: unknown): string {
  return formatNumber(value)
}

/** 百分比（40% / 12.5%），模板里统一用它，避免各 partial 各写一份 toFixed */
export function percent(value: unknown): string {
  return formatPercent(value)
}

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

export type Tone = "fg" | "muted" | "accent" | "accent-fg" | string

/** 去掉浮点尾巴：坐标保留两位小数，避免 0.30000000000000004 这类噪声 */
export function num(value: number): string {
  return String(Math.round(value * 100) / 100)
}

/**
 * 输出像素 → 设计坐标系长度（`layout.ts` 的 `outputPx` 的别名，片段里统一写 `px`）。
 *
 * 内容整体按 scale 等比缩放，但上游 lowlighter/metrics 的部分细节是按 480px 下的
 * 绝对像素排布的（计数行 13px、日期 10px、图标 16px）。片段用本函数换算
 * （13 / scale），放大后正好落回上游的观感，不会跟着卡片一起被放大成 16px。
 */
export function px(value: number, scale = 1): number {
  return outputPx(value, scale)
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
  /** 填充透明度（0–1）。上游的标签胶囊就是「主色 @ 19%」而不是描边 */
  fillOpacity?: number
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
    o.fillOpacity !== undefined ? `fill-opacity="${num(o.fillOpacity)}"` : "",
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

export interface IconOptions {
  x: number
  y: number
  size?: number
  tone?: Tone
}

/**
 * 图标字形本身（定位属性由调用方给），供 icon() 与 gauge() 共用同一套着色规则。
 */
function glyph(name: string, tone: Tone, attrs: string): string {
  const shape = ICONS[name]
  if (!shape) return ""
  const cls = toneClass(tone, "c-")
  // 命名色走主题 class + currentColor；#hex 直接写进属性（只写一个属性，避免重复）
  const color = HEX.test(tone) ? tone : "currentColor"
  const paint = shape.stroke
    ? `fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`
    : `fill="${color}"`
  return `<svg${attrs ? ` ${attrs}` : ""} viewBox="0 0 ${shape.viewBox} ${shape.viewBox}" ${paint} aria-hidden="true"${cls ? ` class="${cls}"` : ""}>${shape.body}</svg>`
}

/**
 * 嵌套 <svg> 图标（不放 <use>/<symbol>：多卡拼图里同一页会有多个 SVG，id 容易撞）。
 *
 * 与上游 lowlighter/metrics 一致：Octicons 的 16px 填充图标按 fill 渲染（currentColor，
 * 颜色由主题 class 决定），自绘的线性图标才走 stroke。
 */
export function icon(name: string, o: IconOptions): string {
  const size = o.size ?? 16
  return glyph(name, o.tone ?? "icon", `x="${num(o.x)}" y="${num(o.y)}" width="${num(size)}" height="${num(size)}"`)
}

/**
 * 成就进度环（对齐上游 lowlighter/metrics 的 `.achievement .icon`）：
 * 44×44 的 60 视口里画 r=25、stroke-width 6 的底环（20% 不透明度）+ 进度弧
 * （从 12 点方向顺时针，`stroke-dasharray = 进度 × 周长`），环心放成就图标。
 *
 * 上游用 `progress * 155`（r=25 的近似周长）与 `rotate(-90 28 28)`，这里同一思路、
 * 周长取精确值；进度为 0 时只画底环（上游 rank=X 且无进度时同样不画弧）。
 */
export interface GaugeOptions {
  x: number
  y: number
  /** 外框边长（px），默认 44 —— 与上游 `.achievement .icon` 的 44×44 一致 */
  size?: number
  /** 0–1 的进度；超出范围会被夹到 [0, 1] */
  progress: number
  /** 环的颜色（命名色走主题 class，#hex 直接写属性） */
  tone?: Tone
  /** 环心图标名（省略则不画图标） */
  icon?: string
  /** 图标颜色，默认与环同色 */
  iconTone?: Tone
  /** 图标边长（按 60 视口计），默认 26 */
  iconSize?: number
}

export function gauge(o: GaugeOptions): string {
  const size = o.size ?? 44
  const tone = o.tone ?? "accent"
  const r = 25
  const circumference = 2 * Math.PI * r
  const progress = Math.max(0, Math.min(1, Number(o.progress) || 0))
  const cls = HEX.test(tone) ? "" : ` class="cm-s-${tone}"`
  const stroke = HEX.test(tone) ? ` stroke="${tone}"` : ""
  const ring = (extra: string): string =>
    `<circle${cls} r="${r}" cx="28" cy="28" fill="none" stroke-width="6"${stroke}${extra}/>`

  const parts = [ring(` stroke-opacity="0.2"`)]
  if (progress > 0) {
    parts.push(ring(` stroke-linecap="round" stroke-dasharray="${num(progress * circumference)} ${num(circumference)}" transform="rotate(-90 28 28)"`))
  }
  if (o.icon) {
    const iconSize = o.iconSize ?? 26
    parts.push(glyph(o.icon, o.iconTone ?? tone, `x="${num(28 - iconSize / 2)}" y="${num(28 - iconSize / 2)}" width="${num(iconSize)}" height="${num(iconSize)}"`))
  }
  return `<svg x="${num(o.x)}" y="${num(o.y)}" width="${num(size)}" height="${num(size)}" viewBox="0 0 60 60">${parts.join("")}</svg>`
}

/**
 * 区块标题行：左侧 16px 灰色图标 + 16px 主色标题，右侧 12px 关键指标（数字主色、单位灰色）。
 *
 * 字重与间距对齐上游 lowlighter/metrics：标题走 h2 的**常规字重 400**（不是加粗），
 * 图标与标题之间留 8px（上游 `.field svg { margin: 0 8px }`）。
 */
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

const METRIC_VALUE = /^[\d.,]+[kmb]?$/i

export function head(o: HeadOptions): string {
  const left = o.left ?? 8
  const top = o.top ?? 8
  const h = o.height ?? 24
  const iconSize = o.iconSize ?? 16
  const titleSize = o.titleSize ?? 16
  const baseline = top + h / 2 + titleSize * 0.36
  const parts: string[] = []

  const titleX = left + iconSize + 8
  parts.push(icon(o.icon, { x: left, y: top + (h - iconSize) / 2, size: iconSize, tone: "icon" }))

  const reserve = o.metric ? 98 : 0
  const title = fitText(o.title, o.right - titleX - reserve, titleSize)
  parts.push(text(title, { x: titleX, y: baseline, size: titleSize, weight: 400, tone: "accent" }))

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

/**
 * 胶囊标签（语言、license、mutual 之类）。返回宽度以便调用方继续排布。
 *
 * 与上游 lowlighter/metrics 的 label 胶囊一致：**同色半透明填充**（主色 @ 19%）+ 同色文字，
 * 不描边、整圈圆角。`stroke` 保留给需要实线轮廓的调用方（默认不描边）。
 */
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
  const tone = o.tone ?? "accent"
  const svg = rect({
    x, y, width, height, rx: height / 2,
    fill: tone, fillOpacity: 0.19,
    stroke: o.stroke, strokeWidth: o.stroke ? 1 : undefined,
  })
    + text(label, { x: x + width / 2, y: mid(y, height, size), size, tone, anchor: "middle" })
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
      // 与 pill() 同一套观感：主色半透明填充 + 主色文字，不描边
      parts.push(rect({ x: bx, y: by, width: badgeW, height: badgeH, rx: 7.5, fill: "accent", fillOpacity: 0.19 }))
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
  /** 16px 图标名（可省略：纯文字项） */
  icon?: string
  /** 图标颜色：默认 icon（中性灰）；#hex 直接写进属性（语言色点用接口给的真实语言色） */
  iconTone?: Tone
  text: string
}

export interface MetaRunOptions {
  x: number
  y: number
  anchor?: "start" | "end"
  /** 文字字号，默认 12 */
  size?: number
  /** 图标边长，默认 16 */
  iconSize?: number
  /** 项间距，默认 12 */
  gap?: number
  /** 图标与文字间距，默认 4 */
  iconGap?: number
  /**
   * 可用宽度上限：超出时**从尾部丢项**（至少留一项），
   * 只剩一项仍超宽时把该项文字截断到放得下。
   * 仓库计数行靠它保证不越出卡片右边界。
   */
  maxWidth?: number
}

/**
 * 一行元数据：图标（默认 16px 中性灰，可按项给色）+ 灰色文字，项间距 12。
 * anchor="end" 时以 o.x 为右边界整体右对齐，返回实际宽度以便左簇避让。
 *
 * 尺寸可覆盖：上游 lowlighter/metrics 的 `.infos` 是 13px 文字 + 16px 图标 + 16px 项间距，
 * 这些是它在 480px 下的**绝对像素**，片段用 h.px() 换算成设计坐标后传进来。
 */
export function metaRun(
  items: MetaEntry[],
  o: MetaRunOptions,
): { svg: string; width: number } {
  const size = o.size ?? 12
  const list = items.filter(item => item.text !== "" && item.text !== undefined)
  if (!list.length) return { svg: "", width: 0 }
  const iconSize = o.iconSize ?? 16
  const gap = o.gap ?? 12
  const iconGap = o.iconGap ?? 4

  const iconWidth = (item: MetaEntry): number => (item.icon ? iconSize + iconGap : 0)
  const itemWidth = (item: MetaEntry): number => iconWidth(item) + textWidth(item.text, size)
  const kept = list.map(item => ({ ...item }))
  const measure = (): number =>
    kept.reduce((sum, item) => sum + itemWidth(item), 0) + gap * Math.max(0, kept.length - 1)

  // 超宽时从尾部丢项：上游顺序里尾部是 PR / issue / fork，丢掉的正是最次要的信息
  if (o.maxWidth !== undefined && o.maxWidth > 0) {
    while (kept.length > 1 && measure() > o.maxWidth) kept.pop()
    if (kept.length === 1 && measure() > o.maxWidth) {
      const only = kept[0]
      const fitted = fitText(only.text, o.maxWidth - iconWidth(only), size)
      if (!fitted) return { svg: "", width: 0 }
      kept[0] = { ...only, text: fitted }
    }
  }

  const total = measure()
  let cursor = o.anchor === "end" ? o.x - total : o.x
  const baseline = o.y + iconSize / 2 + size * 0.36
  const parts: string[] = []
  kept.forEach(item => {
    if (item.icon) {
      parts.push(icon(item.icon, { x: cursor, y: o.y, size: iconSize, tone: item.iconTone ?? "icon" }))
      cursor += iconSize + iconGap
    }
    parts.push(text(item.text, { x: cursor, y: baseline, size, tone: "muted" }))
    cursor += textWidth(item.text, size) + gap
  })
  return { svg: parts.join(""), width: total }
}

export interface RepoRowDrawOptions {
  /** 行顶（设计单位） */
  top: number
  /** 片段可用宽度（设计单位，即 innerWidth） */
  width: number
  /** 输出宽度 / 设计宽度：计数行与日期按上游 480px 的绝对像素排布 */
  scale?: number
  left?: number
}

/**
 * 一行仓库 —— repositories / stars / activity / pinned 四个插件共用，
 * 版式对齐上游 lowlighter/metrics 的 `.repository`：
 *
 * - 标题行：16px 图标（fork 仓库用 fork 图标）+ 主色名称 + 右对齐日期（同一基线）
 * - 描述行（可选）：灰色单行，超宽截断
 * - 计数行：语言色点 + 语言名 → license → ★ → fork → issue → PR，顺序与上游 `.infos` 一致
 *
 * 尺寸口径：名称、描述按设计坐标**同比放大**（480 宽时 14→17px、12→15px）；
 * 计数行与日期用上游在 480px 下的原值（13px / 10px / 16px 图标 / 16px 项间距），
 * 因此一行放得下六项。计数为 0 也照画（与上游一致），拿不到精确值的项不画。
 */
export function repoRow(row: RepoRow, o: RepoRowDrawOptions): string {
  const left = o.left ?? 8
  const right = o.width - 8
  const scale = o.scale ?? 1
  const ICON = 16
  const NAME_X = left + ICON + 8
  const NAME_BASELINE = o.top + 15
  const nameSize = 14
  const dateSize = px(10, scale)
  const descSize = 12
  const parts: string[] = []

  const date = row.date ? `${row.dateLabel} ${row.date}`.trim() : ""
  const dateW = date ? textWidth(date, dateSize) + 8 : 0

  parts.push(icon(row.fork ? "fork" : "repo", { x: left, y: o.top + 2, size: ICON, tone: "icon" }))

  const name = fitText(row.label, right - NAME_X - dateW, nameSize)
  if (name) parts.push(text(name, { x: NAME_X, y: NAME_BASELINE, size: nameSize, tone: "accent" }))
  if (date) parts.push(text(date, { x: right, y: NAME_BASELINE, size: dateSize, tone: "muted", anchor: "end" }))

  if (row.description) {
    const description = fitText(row.description, right - NAME_X, descSize)
    if (description) parts.push(text(description, { x: NAME_X, y: o.top + 31, size: descSize, tone: "muted" }))
  }

  const items: MetaEntry[] = []
  if (row.language) items.push({ icon: "dot", iconTone: row.color, text: row.language })
  if (row.license) items.push({ icon: "law", text: row.license })
  items.push({ icon: "star", text: row.stars })
  items.push({ icon: "fork", text: row.forks })
  if (row.issues !== undefined) items.push({ icon: "issue", text: row.issues })
  if (row.pulls !== undefined) items.push({ icon: "git-pull-request", text: row.pulls })

  // 计数行先按上游的 16px 项间距排；放不下就逐级收紧间距（12 / 8 / 6 / 4），
  // 仍放不下才交给 metaRun 从尾部丢项 —— 宁可挤一点，也别把 PR / issue 计数悄悄丢掉。
  const metaTop = o.top + (row.description ? 38 : 20)
  const metaWidth = right - NAME_X
  const base = { x: NAME_X, y: metaTop, size: px(13, scale), iconSize: px(16, scale), iconGap: px(4, scale) }
  const gaps = [px(16, scale), px(12, scale), px(8, scale), px(6, scale), px(4, scale)]
  let meta = metaRun(items, { ...base, gap: gaps[0] })
  for (const gap of gaps.slice(1)) {
    if (meta.width <= metaWidth) break
    meta = metaRun(items, { ...base, gap })
  }
  if (meta.width > metaWidth) meta = metaRun(items, { ...base, gap: gaps[gaps.length - 1], maxWidth: metaWidth })
  if (meta.svg) parts.push(`<g class="repo-meta">${meta.svg}</g>`)

  return parts.join("")
}
