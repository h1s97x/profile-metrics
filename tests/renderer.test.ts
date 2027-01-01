import assert from "node:assert/strict"
import { describe, test } from "node:test"

import * as utils from "../src/utils.ts"
import { registry } from "../src/plugins/index.ts"
import { DEFAULT_WIDTH, canvasHeight, listTemplates, renderPartial, renderSvg } from "../src/renderer.ts"
import { scaleFor } from "../src/layout.ts"
import type { Plugin } from "../src/types.ts"
import { makeApi } from "./helpers.ts"

const TEMPLATES = await listTemplates()

const section = (html: string, height: number) => ({ html, height })

/** 默认输出宽度（480）下的缩放系数，以及「设计高度 → 输出高度」的换算 */
const K = scaleFor(DEFAULT_WIDTH)
const scaled = (design: number): number => Math.ceil(design * K)

describe("listTemplates", () => {
  test("按目录列出可用模板", async () => {
    const templates = await listTemplates()
    assert.deepEqual([...templates].sort(), ["classic", "terminal"])
    assert.ok(templates.every(name => !name.includes(".")), `混入非目录项: ${templates.join(", ")}`)
  })
})

describe("模板与插件解耦", () => {
  const plugins = Object.values(registry)
  const dataFor = async (plugin: Plugin) =>
    plugin.prepare({
      api: makeApi(),
      config: { username: "someone", width: 480, timeout: 5000 },
      utils,
      options: Object.fromEntries(Object.entries(plugin.inputs ?? {}).map(([k, s]) => [k, s.default])),
    })

  // 这是「模板与插件解耦」的核心主张，此前只存在于文档里，没有断言。
  // 两个方向都要证明：高度无关模板（解耦成立），呈现确实不同（解耦有意义）。
  test("同一插件在不同模板下高度一致", async () => {
    for (const plugin of plugins) {
      const data = await dataFor(plugin)
      const heights = await Promise.all(
        TEMPLATES.map(template => renderPartial({ template, plugin, data }).then(result => result.height)),
      )
      assert.equal(new Set(heights).size, 1, `${plugin.name} 在各模板下高度不一致: ${heights.join(", ")}`)
    }
  })

  test("同一插件在不同模板下呈现不同", async () => {
    for (const plugin of plugins) {
      const data = await dataFor(plugin)
      const htmls = await Promise.all(
        TEMPLATES.map(template => renderPartial({ template, plugin, data }).then(result => result.html)),
      )
      // 至少要有两个模板，否则无从比较
      assert.ok(TEMPLATES.length >= 2)
      assert.notEqual(htmls[0], htmls[1], `${plugin.name} 在两个模板下渲染结果相同`)
    }
  })

  test("terminal 使用等宽字体与命令提示符", async () => {
    const data = await dataFor(registry.base)
    const { html } = await renderPartial({ template: "terminal", plugin: registry.base, data })

    assert.match(html, /term-prompt/)
    assert.match(html, /whoami/)
    // 不需要头像：terminal 用文本行呈现，与 classic 的 96px 头像不同
    assert.ok(!html.includes("base-avatar"))
  })

  test("terminal 的 stacks 用字符条而非 div 条", async () => {
    const data = await dataFor(registry.stacks)
    const { html } = await renderPartial({ template: "terminal", plugin: registry.stacks, data })

    assert.match(html, /█/)
    assert.match(html, /░/)
    assert.ok(!html.includes("stacks-bar"), "不应复用 classic 的 div 进度条")
  })
})

describe("renderPartial", () => {
  test("模板未提供该插件的片段时给出明确错误，而不是崩溃", async () => {
    await assert.rejects(
      () => renderPartial({ template: "classic", plugin: { name: "nope", height: () => 10 }, data: {} }),
      /模板 "classic" 未提供 nope 的渲染片段/,
    )
  })

  test("用户可控字段被 HTML 转义，避免 SVG 注入", async () => {
    const data = {
      name: "<script>alert(1)</script>",
      login: "x", avatar: "data:,", bio: "", meta: "", joined: "", verified: false, stats: [],
    }
    const { html } = await renderPartial({ template: "classic", plugin: registry.base, data })
    assert.ok(html.includes("&lt;script&gt;"))
    assert.ok(!html.includes("<script>"))
  })
})

describe("renderSvg", () => {
  test("总高 = 上下内边距 + 各插件高度 + 区块间距 + 页脚（设计单位），输出高度再乘缩放系数", async () => {
    const { height } = await renderSvg({
      sections: [section("<b>a</b>", 100), section("<i>b</i>", 50)],
      footer: "footer",
    })
    // 设计坐标系：16*2 + (100 + 12 + 50) + 24 = 218
    assert.equal(height, scaled(218))
  })

  test("只有一个区块时没有间距，无页脚时不留页脚高度", async () => {
    const withFooter = await renderSvg({ sections: [section("a", 100)], footer: "x" })
    assert.equal(withFooter.height, scaled(156))
    const withoutFooter = await renderSvg({ sections: [section("a", 100)], footer: "" })
    assert.equal(withoutFooter.height, scaled(132))
  })

  test("告警块作为一个普通区块参与高度计算", async () => {
    const { svg, height } = await renderSvg({
      sections: [section("a", 100)],
      warnings: ["calendar: boom", "stacks: boom"],
      footer: "x",
    })
    // 设计坐标系：32 + (告警 18 + 2*20 + 间距 12 + 100) + 24 = 226
    assert.equal(height, scaled(226))
    assert.match(svg, /<g class="plugin-warnings"/)
    assert.match(svg, /calendar: boom/)
  })

  test("无告警时不渲染告警块", async () => {
    const { svg } = await renderSvg({ sections: [section("a", 100)] })
    // 只匹配标签：style.css 里也有 .plugin-warnings 选择器
    assert.ok(!svg.includes('<g class="plugin-warnings"'))
  })

  test("dark 主题换背景色，width 原样透传", async () => {
    const { svg } = await renderSvg({ sections: [section("a", 100)], width: 600, theme: "dark" })
    assert.match(svg, /fill="#0d1117"/)
    assert.match(svg, /width="600"/)
  })

  test("产物是完整 SVG：根标签带尺寸，内含各区块与页脚", async () => {
    const { svg } = await renderSvg({ sections: [section("<b>hi</b>", 100)], footer: "Last updated" })
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
    assert.match(svg, new RegExp(`viewBox="0 0 ${DEFAULT_WIDTH} \\d+"`))
    assert.ok(svg.trimEnd().endsWith("</svg>"))
    assert.match(svg, /<b>hi<\/b>/)
    assert.match(svg, /Last updated/)
  })

  test("内容在 390 设计宽里排布，整体按 scale 放大到输出宽度", async () => {
    const { svg, height } = await renderSvg({ sections: [section("a", 100)], footer: "x" })

    // 根元素与裁剪按输出像素，内容包在 scale 组里，内边距仍是设计单位的 16
    assert.match(svg, new RegExp(`width="${DEFAULT_WIDTH}"`))
    assert.match(svg, new RegExp(`height="${height}"`))
    assert.ok(svg.includes(`transform="scale(${K})"`), `缺少 scale 组: ${K}`)
    assert.ok(svg.includes(`transform="translate(16, 16)"`), "内边距应保持设计单位")

    // 宽度等于设计宽时不缩放，输出高度就是设计高度
    const native = await renderSvg({ sections: [section("a", 100)], footer: "x", width: 390 })
    assert.ok(native.svg.includes('transform="scale(1)"'))
    assert.equal(native.height, 156)
  })

  test("页脚与上游一致：10px 斜体右对齐、按 \" · \" 拆两行、不放图标", async () => {
    const footer = "Last updated 1 Jan 2027 12:25 UTC · profile-metrics for GitHub"
    const { svg } = await renderSvg({ sections: [section("a", 100)], footer })
    const group = /<g class="plugin-footer"[\s\S]*?<\/g>/.exec(svg)?.[0] ?? ""

    assert.ok(group.includes("Last updated 1 Jan 2027 12:25 UTC"), `页脚时间行缺失: ${group}`)
    assert.ok(group.includes("profile-metrics for GitHub"), `页脚署名行缺失: ${group}`)
    assert.ok(!group.includes("…"), "页脚不应出现省略号")
    assert.ok(!group.includes("<svg"), "页脚不再放时钟图标")
    const lines = [...group.matchAll(/<text[^>]*>/g)].map(match => match[0])
    assert.equal(lines.length, 2, `页脚应为两行: ${group}`)
    for (const line of lines) {
      assert.match(line, /font-size="10"/)
      assert.match(line, /text-anchor="end"/)
      assert.match(line, /cm-italic/)
    }
  })

  test("页脚行放不下时缩小字号，整行收下而不是截断", async () => {
    const footer = `Last updated 1 Jan 2027 12:25 UTC · ${"x".repeat(70)}`
    const { svg } = await renderSvg({ sections: [section("a", 100)], footer })
    const group = /<g class="plugin-footer"[\s\S]*?<\/g>/.exec(svg)?.[0] ?? ""

    assert.ok(!group.includes("…"), `页脚被截断: ${group}`)
    const size = Number(/font-size="([\d.]+)"/.exec(group)?.[1])
    assert.ok(size > 0 && size < 10, `字号应小于 10px，实际 ${size}`)
  })
})

describe("canvasHeight", () => {
  test("不渲染即可算出高度（设计单位），与 renderSvg 的输出高度一致", async () => {
    const sections = [section("a", 100), section("b", 40)]
    const shared = { sections, padding: 16, gap: 12 }
    // 设计坐标系：32 + (100 + 12 + 40) + 24
    assert.equal(canvasHeight({ ...shared, footer: "Last updated" }), 208)
    const { height } = await renderSvg({ ...shared, footer: "Last updated" })
    assert.equal(height, scaled(208))
  })

  test("minHeight 把矮的卡片补高，内容仍顶对齐", async () => {
    const short = await renderSvg({ sections: [section("a", 100)], minHeight: 400 })
    assert.equal(short.height, scaled(400))
    assert.match(short.svg, new RegExp(`height="${scaled(400)}"`))
    // 高于 minHeight 时不受影响
    const tall = await renderSvg({ sections: [section("a", 900)], minHeight: 400 })
    assert.equal(tall.height, scaled(932))
  })
})
