import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import { describe, test } from "node:test"

import { ICONS } from "../src/icons.ts"
import { icon } from "../src/svg.ts"
import { ROOT } from "./helpers.ts"

/**
 * 图标体系：Octicons 16px 填充图标 + 两个自绘图标。
 *
 * 为什么要盯住它：图标名散落在 partial 与插件里（成就目标、贡献行映射表都是间接引用），
 * 改名或漏一个图标时渲染只会静默少一个图标，肉眼在卡片上很难发现。
 */

/** 源码里搜不到字面量的间接引用：映射表的值、成就目标图标、steam 字段图标 */
const INDIRECT = [
  "git-commit", "git-pull-request", "eye", "alert-circle", "zap",
  "package", "star", "users", "calendar", "user",
  "code", "organization", "location", "link", "clock", "gamepad", "steam",
  // 仓库行（repositories / stars / activity / pinned）的图标收在 src/svg.ts 的 repoRow() 里，
  // 不在扫描范围内，因此在这里显式登记
  "repo", "fork", "dot", "law", "issue",
]

/** 自绘的实心图标（Octicons 没有）：允许 24 viewBox */
const CUSTOM_FILL = new Set(["steam"])

const listFiles = async (dir: string): Promise<string[]> =>
  (await fs.readdir(dir, { recursive: true }))
    .map(entry => path.join(dir, entry))
    .filter(file => /\.(?:ts|ejs)$/.test(file))

describe("图标字形表", () => {
  test("partial 与插件引用的图标名都存在", async () => {
    const names = new Set<string>(INDIRECT)
    const files = [
      ...await listFiles(path.join(ROOT, "src", "templates", "classic")),
      ...await listFiles(path.join(ROOT, "src", "plugins")),
    ]
    for (const file of files) {
      const content = await fs.readFile(file, "utf8")
      for (const match of content.matchAll(/\bicon(?::\s*|\(\s*)"([a-z-]+)"/g)) names.add(match[1])
    }
    const missing = [...names].filter(name => !ICONS[name])
    assert.deepEqual(missing, [], `这些图标名在字形表里找不到: ${missing.join(", ")}`)
    assert.ok(names.size >= 20, `只扫到 ${names.size} 个图标名，扫描范围可能不对`)
  })

  test("Octicons 字形是 16px 填充路径，线性图标是 24 viewBox", () => {
    for (const [name, glyph] of Object.entries(ICONS)) {
      assert.ok(glyph.body.includes("<path"), `${name} 的字形里没有 <path>`)
      if (glyph.stroke) {
        assert.equal(glyph.viewBox, 24, `${name} 是线性图标，viewBox 应为 24`)
        continue
      }
      if (CUSTOM_FILL.has(name)) continue
      assert.equal(glyph.viewBox, 16, `${name} 应为 16px Octicon`)
    }
  })
})

describe("icon() 渲染", () => {
  test("填充图标按 fill 渲染，不带 stroke", () => {
    const svg = icon("star", { x: 0, y: 0 })
    assert.match(svg, /viewBox="0 0 16 16"/)
    assert.match(svg, /fill="currentColor"/)
    assert.ok(!svg.includes("stroke="), `填充图标不应带 stroke: ${svg}`)
    assert.match(svg, /class="cm-c-icon"/, "默认用图标灰 #959da5（与上游一致）")
  })

  test("线性图标按 stroke 渲染", () => {
    const svg = icon("gamepad", { x: 0, y: 0 })
    assert.match(svg, /viewBox="0 0 24 24"/)
    assert.match(svg, /stroke="currentColor"/)
  })

  test("#hex 主题色只落一个属性", () => {
    const svg = icon("star", { x: 0, y: 0, tone: "#ff0000" })
    assert.match(svg, /fill="#ff0000"/)
    assert.ok(!svg.includes("currentColor"), `hex 主题色不应再带 currentColor: ${svg}`)
    assert.ok(!svg.includes("class="), "hex 主题色不需要主题 class")
  })

  test("未知图标名返回空串（不抛错、不留空 svg）", () => {
    assert.equal(icon("no-such-icon", { x: 0, y: 0 }), "")
  })
})
