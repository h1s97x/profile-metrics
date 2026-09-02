import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { registry } from "../src/plugins/index.js"
import { listTemplates, renderPartial, renderSvg } from "../src/renderer.js"

const section = (html, height) => ({ html, height })

describe("listTemplates", () => {
  test("按目录列出可用模板", async () => {
    const templates = await listTemplates()
    assert.ok(templates.includes("classic"))
    assert.ok(templates.every(name => !name.includes(".")), `混入非目录项: ${templates.join(", ")}`)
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
  test("总高 = 上下内边距 + 各插件高度 + 区块间距 + 页脚", async () => {
    const { height } = await renderSvg({
      sections: [section("<b>a</b>", 100), section("<i>b</i>", 50)],
      footer: "footer",
    })
    // 16*2 + (100 + 12 + 50) + 24
    assert.equal(height, 218)
  })

  test("只有一个区块时没有间距，无页脚时不留页脚高度", async () => {
    const withFooter = await renderSvg({ sections: [section("a", 100)], footer: "x" })
    assert.equal(withFooter.height, 156)
    const withoutFooter = await renderSvg({ sections: [section("a", 100)], footer: "" })
    assert.equal(withoutFooter.height, 132)
  })

  test("告警块作为一个普通区块参与高度计算", async () => {
    const { svg, height } = await renderSvg({
      sections: [section("a", 100)],
      warnings: ["calendar: boom", "stacks: boom"],
      footer: "x",
    })
    // 32 + (告警 18 + 2*20 + 间距 12 + 100) + 24
    assert.equal(height, 226)
    assert.match(svg, /<section class="plugin-warnings"/)
    assert.match(svg, /calendar: boom/)
  })

  test("无告警时不渲染告警块", async () => {
    const { svg } = await renderSvg({ sections: [section("a", 100)] })
    // 只匹配标签：style.css 里也有 .plugin-warnings 选择器
    assert.ok(!svg.includes('<section class="plugin-warnings"'))
  })

  test("dark 主题换背景色，width 原样透传", async () => {
    const { svg } = await renderSvg({ sections: [section("a", 100)], width: 600, theme: "dark" })
    assert.match(svg, /fill="#0d1117"/)
    assert.match(svg, /width="600"/)
  })

  test("产物是完整 SVG：根标签带尺寸，内含各区块与页脚", async () => {
    const { svg } = await renderSvg({ sections: [section("<b>hi</b>", 100)], footer: "Last updated" })
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
    assert.match(svg, /viewBox="0 0 480 \d+"/)
    assert.ok(svg.trimEnd().endsWith("</svg>"))
    assert.match(svg, /<b>hi<\/b>/)
    assert.match(svg, /Last updated/)
  })
})
