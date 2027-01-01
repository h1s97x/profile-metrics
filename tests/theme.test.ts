import assert from "node:assert/strict"
import { describe, test } from "node:test"

import * as palette from "../src/palette.ts"
import * as utils from "../src/utils.ts"
import { registry } from "../src/plugins/index.ts"
import { renderPartial, renderSvg } from "../src/renderer.ts"
import type { Plugin } from "../src/types.ts"
import { defaultOptions, makeApi } from "./helpers.ts"

const section = (html: string, height: number) => ({ html, height })

const config = { username: "someone", width: 390, timeout: 5000 }
const prepare = (plugin: Plugin, { api = makeApi(), options = {} }: { api?: Parameters<typeof makeApi>[0]; options?: Record<string, unknown> } = {}) =>
  plugin.prepare({ api: makeApi(api), config, utils, options: { ...defaultOptions(plugin), ...options } })

const HEX = /^#[0-9a-f]{6}$/

describe("palette 主题预设", () => {
  test("五个预设 × 深浅都能解析出完整配色", () => {
    assert.deepEqual([...palette.PRESETS], ["github", "tokyonight", "gruvbox", "radical", "transparent"])
    for (const preset of palette.PRESETS) {
      for (const theme of ["light", "dark"]) {
        const p = palette.resolvePalette({ preset, theme })
        for (const key of ["fg", "muted", "border", "accent", "accentFg", "card", "track", "good", "icon"] as const) {
          assert.match(p[key], HEX, `${preset}/${theme}.${key} 不是颜色: ${p[key]}`)
        }
        assert.equal(p.cal.length, 5)
        for (const color of p.cal) assert.match(color, HEX, `${preset}/${theme} 色阶非法: ${color}`)
        // transparent 只去掉背景；其余预设都有实底色
        assert.equal(p.background === "none", preset === "transparent")
        // 图标固定中性灰
        assert.equal(p.icon, "#959da5")
      }
    }
  })

  test("github 预设的深浅配色与旧版写死值一致", () => {
    const light = palette.resolvePalette({ preset: "github", theme: "light" })
    assert.equal(light.background, "#ffffff")
    assert.equal(light.fg, "#1f2328")
    assert.equal(light.accent, "#0969da")
    assert.equal(light.cal[4], "#216e39")
    const dark = palette.resolvePalette({ preset: "github", theme: "dark" })
    assert.equal(dark.background, "#0d1117")
    assert.equal(dark.accent, "#58a6ff")
    assert.equal(dark.cal[4], "#39d353")
    // 不写 preset / theme 时回落 github/light
    assert.deepEqual(palette.resolvePalette(), light)
  })

  test("未知预设与非法 accent 直接报错", () => {
    assert.throws(
      () => palette.resolvePalette({ preset: "nope" }),
      /未知主题预设 "nope"（可用: github, tokyonight, gruvbox, radical, transparent）/,
    )
    assert.throws(() => palette.resolvePalette({ accent: "red" }), /accent 不是合法的十六进制颜色: "red"/)
    assert.throws(() => palette.resolvePalette({ accent: "#12345" }), /accent 不是合法的十六进制颜色/)
  })

  test("自定义 accent 规范化、推导色阶，并按亮度选主色上的文字色", () => {
    const p = palette.resolvePalette({ accent: "#f80" })
    assert.equal(p.accent, "#ff8800")
    assert.equal(p.customAccent, true)
    // 色阶 0 保持格子底色，4 就是主色，中间三档由底色与主色渐变而来
    assert.equal(p.cal[0], palette.resolvePalette().cal[0])
    assert.equal(p.cal[4], "#ff8800")
    assert.equal(new Set(p.cal).size, 5)
    // 亮黄主色配深色文字，深色主色配白字
    assert.equal(palette.resolvePalette({ accent: "#ffe066" }).accentFg, "#0d1117")
    assert.equal(palette.resolvePalette({ accent: "#123456" }).accentFg, "#ffffff")
    // transparent 预设下推导色阶仍有底色可混
    const t = palette.resolvePalette({ preset: "transparent", theme: "dark", accent: "#f80" })
    assert.equal(t.background, "none")
    assert.equal(new Set(t.cal).size, 5)
  })

  test("applyTokens 替换已知占位符，未知的保留原样", () => {
    const tokens = palette.cssTokens(palette.resolvePalette({ theme: "dark" }))
    assert.equal(palette.applyTokens("x { fill: {{accent}}; stroke: {{ cal4 }} }", tokens), "x { fill: #58a6ff; stroke: #39d353 }")
    assert.equal(palette.applyTokens("x { foo: {{unknown}} }", tokens), "x { foo: {{unknown}} }")
  })
})

describe("renderSvg 主题与预设", () => {
  test("默认 github/light：样式占位符全部替换，根节点带主题 class", async () => {
    const { svg } = await renderSvg({ sections: [section("<g/>", 100)] })
    assert.ok(!svg.includes("{{"), "style.css 的 {{token}} 没替换干净")
    assert.match(svg, /class="profile-metrics theme-light preset-github"/)
    assert.match(svg, /\.cm-accent \{ fill: #0969da; \}/)
    assert.ok(svg.includes('fill="#ffffff"'))
  })

  test("preset 与 custom accent 生效", async () => {
    const tokyo = (await renderSvg({ sections: [section("x", 40)], preset: "tokyonight", theme: "dark" })).svg
    assert.match(tokyo, /preset-tokyonight/)
    assert.match(tokyo, /class="profile-metrics theme-dark preset-tokyonight"/)
    assert.ok(tokyo.includes('fill="#1a1b26"'))
    assert.match(tokyo, /\.cm-accent \{ fill: #7aa2f7; \}/)

    const custom = (await renderSvg({ sections: [section("x", 40)], accent: "#e0357a" })).svg
    assert.match(custom, /\.cm-accent \{ fill: #e0357a; \}/)
    assert.ok(!custom.includes("stop-color"), "顶部渐变雾带已移除，不应再有 stop-color")
    // 自定义主色也进日历色阶与当前格描边
    assert.match(custom, /\.cal-l4 \{ fill: #e0357a; \}/)
    assert.match(custom, /\.cal-today \{ stroke: #e0357a;/)

    const transparent = (await renderSvg({ sections: [section("x", 40)], preset: "transparent" })).svg
    assert.ok(transparent.includes('fill="none"'))
    assert.ok(!transparent.includes("cm-band"), "不应再有顶部色带")
    // 整卡厚重边框已去掉：背景透明时只有背景 rect，没有任何 x=0.5 描边 rect
    assert.ok(!/<rect x="0\.5" y="0\.5"/.test(transparent))
  })

  test("非法 preset / accent 让渲染直接失败，而不是悄悄回落", async () => {
    await assert.rejects(() => renderSvg({ sections: [section("x", 40)], preset: "nope" }), /未知主题预设 "nope"/)
    await assert.rejects(() => renderSvg({ sections: [section("x", 40)], accent: "blue" }), /accent 不是合法的十六进制颜色/)
  })

  test("全模板下 classic 输出不再含 foreignObject", async () => {
    for (const plugin of Object.values(registry)) {
      const data = await prepare(plugin)
      const { html, height } = await renderPartial({ template: "classic", plugin, data })
      assert.ok(!html.includes("foreignObject"), `classic/${plugin.name} 仍含 foreignObject`)
      assert.ok(html.includes("<text") || html.includes("<g"), `classic/${plugin.name} 没有任何 SVG 图元`)
      const trimmed = html.trim()
      assert.ok(
        trimmed.startsWith(`<g class="plugin-${plugin.name}" data-height="${height}">`),
        `classic/${plugin.name} 根节点或高度契约变了: ${trimmed.slice(0, 80)}`,
      )
    }
  })

  test("无头像 / 占位头像时画 monogram，不再输出灰色人形", async () => {
    for (const avatar of ["", utils.PLACEHOLDER]) {
      const data = await prepare(registry.base, { api: { user: async () => ({ username: "ada", nickname: "Ada Lovelace", avatar }) } })
      const { html } = await renderPartial({ template: "classic", plugin: registry.base, data })
      assert.ok(!html.includes("base-avatar"), "不应再画 <image> 头像")
      assert.ok(!html.includes(utils.PLACEHOLDER) && !html.includes("data:image/svg+xml;base64,"), "不应包含灰色占位图")
      assert.match(html, /class="cm-card cm-s-border base-monogram"/)
      assert.match(html, /class="cm-fg base-monogram-text"[^>]*>AL</)
    }
  })

  test("有头像时输出 64px 圆形头像并带中性描边", async () => {
    const data = await prepare(registry.base)
    const { html } = await renderPartial({ template: "classic", plugin: registry.base, data })
    assert.match(html, /<image class="base-avatar"[^>]*width="64" height="64"/)
    assert.ok(!html.includes("base-monogram"))
    // 头像区几何：头像 64，身份区 133（昵称 + 用户名 + 简介两行 + 元信息两行）+ 统计区 54 + 内边距 16 = 203
    assert.match(html, /data-height="203"/)
  })
})
