import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ejs from "ejs"

export const TEMPLATES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "templates")

const PADDING = 16
const GAP = 12
const FOOTER_HEIGHT = 24

/**
 * 渲染 SVG。
 *
 * 高度计算：上游 metrics 用 Puppeteer 实测 #metrics-end 的 Y 偏移（image.svg 里 height="99999"）。
 * 这里不引入浏览器，改为「插件声明高度」契约：每个插件导出 height(data)，
 * partial 用内联 style="height:Npx" 保证 HTML 实际高度与声明一致，累加即得精确总高。
 */
export async function renderSvg({ template = "classic", sections, width = 480, theme = "light", footer = "" }) {
  const dir = path.join(TEMPLATES_DIR, template)
  const style = await fs.readFile(path.join(dir, "style.css"), "utf8")

  const bodyHeight = sections.reduce((total, section) => total + section.height, 0)
    + GAP * Math.max(0, sections.length - 1)
  const height = Math.ceil(PADDING * 2 + bodyHeight + (footer ? FOOTER_HEIGHT : 0))
  const background = theme === "dark" ? "#0d1117" : "#ffffff"

  const svg = await ejs.renderFile(path.join(dir, "image.svg.ejs"), {
    width,
    height,
    style,
    sections,
    theme,
    footer,
    background,
    username: sections[0]?.data?.login ?? "",
  }, { async: false })

  return { svg, height }
}

/** 渲染单个插件片段，返回 html 与其声明高度 */
export async function renderPartial({ template, plugin, data }) {
  const file = path.join(TEMPLATES_DIR, template, "partials", `${plugin.partial}.ejs`)
  const height = Number(plugin.height(data)) || 0
  const html = await ejs.renderFile(file, { data, height, plugin }, { async: false })
  return { name: plugin.name, html, height, data }
}

export async function listTemplates() {
  const entries = await fs.readdir(TEMPLATES_DIR, { withFileTypes: true })
  return entries.filter(entry => entry.isDirectory()).map(entry => entry.name)
}
