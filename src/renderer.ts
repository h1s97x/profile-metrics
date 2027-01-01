import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ejs from "ejs"

import type { LayoutSpec, RenderTarget, Section } from "./types.ts"
import { applyTokens, cssTokens, resolvePalette } from "./palette.ts"
import { DESIGN_WIDTH, scaleFor } from "./layout.ts"
import * as svg from "./svg.ts"

export { DESIGN_WIDTH, scaleFor } from "./layout.ts"

export const TEMPLATES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "templates")

const GAP = 12
const FOOTER_HEIGHT = 24
// 告警块：上下 padding 8*2 + 上下边框 1*2，每行 20px
const WARNING_CHROME = 18
const WARNING_ROW = 20

/**
 * 画布布局的默认值与取值范围，导出给 config.ts 与测试共用 ——
 * 此前这些常量写死在渲染器里，用户调宽卡片后内边距却固定，比例会失衡。
 * 导出而非各自维护，避免「改了默认值忘了改文档/测试」这类漂移。
 */
export const LAYOUT: { padding: LayoutSpec; gap: LayoutSpec } = {
  padding: { min: 0, max: 64, default: 16 },
  gap: { min: 0, max: 48, default: GAP },
}

/**
 * 默认输出宽度：480 —— 与上游 lowlighter/metrics 的卡片宽度一致，信息密度才能直接对比。
 * 内容仍按 DESIGN_WIDTH（390）排布，由渲染器统一等比缩放，见 layout.ts。
 * 配置层与渲染器共用，避免两处各写一份。
 */
export const DEFAULT_WIDTH = 480

/** 告警块高度，无告警时为 0 */
function warningsHeight(warnings: string[]): number {
  return warnings.length ? WARNING_CHROME + warnings.length * WARNING_ROW : 0
}

export interface RenderSvgOptions {
  template?: string
  sections: Section[]
  width?: number
  theme?: string
  footer?: string
  warnings?: string[]
  padding?: number
  gap?: number
  /** 主题预设：github / tokyonight / gruvbox / radical / transparent */
  preset?: string
  /** 自定义主色（#rgb / #rrggbb），覆盖预设强调色并按它推导日历色阶 */
  accent?: string
  /**
   * 画布最小高度。多卡片并排时用它把矮的卡片补到与最高的齐平 ——
   * 高度不够就在底部留白，内容保持顶对齐。
   */
  minHeight?: number
}

export interface CanvasHeightOptions {
  sections: Section[]
  warnings?: string[]
  footer?: string
  padding?: number
  gap?: number
}

/**
 * 按高度契约算出画布高度，不渲染。
 *
 * 单独导出是为了「先量后画」：多卡片对齐需要知道所有卡片的高度才能取最大值，
 * 若只能靠 renderSvg 的返回值，就得把每张卡渲染两遍。
 */
export function canvasHeight({
  sections,
  warnings = [],
  footer = "",
  padding = LAYOUT.padding.default,
  gap = LAYOUT.gap.default,
}: CanvasHeightOptions): number {
  // 告警块视作一个普通区块参与排布，保证间距计算一致
  const blocks: Array<{ height: number }> = [
    ...(warnings.length ? [{ height: warningsHeight(warnings) }] : []),
    ...sections,
  ]
  const bodyHeight = blocks.reduce((total, block) => total + block.height, 0)
    + gap * Math.max(0, blocks.length - 1)
  return Math.ceil(padding * 2 + bodyHeight + (footer ? FOOTER_HEIGHT : 0))
}

/**
 * 渲染 SVG。
 *
 * 高度计算：上游 metrics 用 Puppeteer 实测 #metrics-end 的 Y 偏移（image.svg 里 height="99999"）。
 * 这里不引入浏览器，改为「插件声明高度」契约：每个插件导出 height(data)，
 * partial 用内联 style="height:Npx" 保证 HTML 实际高度与声明一致，累加即得精确总高。
 */
export async function renderSvg({
  template = "classic",
  sections,
  width = DEFAULT_WIDTH,
  theme = "light",
  footer = "",
  warnings = [],
  padding = LAYOUT.padding.default,
  gap = LAYOUT.gap.default,
  preset = "github",
  accent,
  minHeight = 0,
}: RenderSvgOptions): Promise<{ svg: string; height: number }> {
  const dir = path.join(TEMPLATES_DIR, template)
  const rawStyle = await fs.readFile(path.join(dir, "style.css"), "utf8")

  // 配色由调色板决定：style.css 里的 {{token}} 按预设 × 深浅替换。
  // 没有占位符的模板（terminal）原样不变。
  const palette = resolvePalette({ preset, theme, accent })
  const style = applyTokens(rawStyle, cssTokens(palette))

  // 内容在设计坐标系（390 宽）里排布，高度契约也按设计单位累加；
  // 输出尺寸 = 设计尺寸 × scale，这样加宽卡片只是整体放大，插件几何不必跟着改。
  const scale = scaleFor(width)
  const designHeight = Math.max(
    canvasHeight({ sections, warnings, footer, padding, gap }),
    Math.ceil(minHeight),
  )
  const height = Math.ceil(designHeight * scale)

  const rendered = await ejs.renderFile(path.join(dir, "image.svg.ejs"), {
    width,
    height,
    designWidth: DESIGN_WIDTH,
    designHeight,
    scale,
    style,
    sections,
    theme,
    footer,
    background: palette.background,
    palette,
    warnings,
    warningsHeight: warningsHeight(warnings),
    padding,
    gap,
    // 外壳里的告警块与页脚也在缩放组内，因此给的是设计坐标系的内宽
    innerWidth: DESIGN_WIDTH - padding * 2,
    h: svg,
    username: sections[0]?.data?.login ?? "",
  }, { async: false })

  return { svg: rendered, height }
}

export interface RenderPartialOptions<TData = any> {
  template: string
  plugin: RenderTarget<TData>
  data: TData
  /** 输出宽度：只用来换算 scale；片段内部一律按设计宽度排布 */
  width?: number
  padding?: number
}

/**
 * 渲染单个插件片段，返回 html 与其声明高度。
 *
 * partial 路径由「模板目录 + 插件名」决定，插件本身不声明 partial ——
 * 否则插件就得知道自己会被哪些模板渲染，插件与模板直接耦合，
 * 新增模板时要回头改所有插件。
 */
export async function renderPartial<TData>({
  template,
  plugin,
  data,
  width = DEFAULT_WIDTH,
  padding = LAYOUT.padding.default,
}: RenderPartialOptions<TData>): Promise<Section<TData> & { name: string; data: TData }> {
  const file = path.join(TEMPLATES_DIR, template, "partials", `${plugin.name}.ejs`)
  const height = Number(plugin.height(data)) || 0
  // 片段在设计坐标系里排布：width / innerWidth 恒为设计值，
  // 输出宽度只通过 scale 影响「按绝对像素排布」的细节（上游 13px 计数行、10px 日期之类）。
  const scale = scaleFor(width)
  const innerWidth = DESIGN_WIDTH - padding * 2

  let html: string
  try {
    html = await ejs.renderFile(file, {
      data,
      height,
      plugin,
      width: DESIGN_WIDTH,
      padding,
      innerWidth,
      scale,
      h: svg,
    }, { async: false })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`模板 "${template}" 未提供 ${plugin.name} 的渲染片段（缺少 partials/${plugin.name}.ejs）`)
    }
    throw error
  }

  return { name: plugin.name, html, height, data }
}

export async function listTemplates(): Promise<string[]> {
  const entries = await fs.readdir(TEMPLATES_DIR, { withFileTypes: true })
  return entries.filter(entry => entry.isDirectory()).map(entry => entry.name)
}
