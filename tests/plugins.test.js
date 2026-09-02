import assert from "node:assert/strict"
import { describe, test } from "node:test"

import * as utils from "../src/utils.js"
import { pluginOptions } from "../src/inputs.js"
import { available, registry, resolve } from "../src/plugins/index.js"
import { renderPartial } from "../src/renderer.js"
import { dateKey, defaultOptions, makeApi } from "./helpers.js"

const config = { username: "someone", width: 480, timeout: 5000 }
const prepare = (plugin, { api = makeApi(), options = {}, width = 480 } = {}) =>
  plugin.prepare({ api, config: { ...config, width }, utils, options: { ...defaultOptions(plugin), ...options } })

describe("插件注册表", () => {
  test("registry 的键与插件 name 一致（键决定 PLUGIN_PLUGINS 的取值）", () => {
    for (const [key, plugin] of Object.entries(registry)) {
      assert.equal(key, plugin.name)
    }
  })

  test("available 列出全部插件", () => {
    assert.deepEqual(available, ["base", "calendar", "stacks"])
  })

  test("resolve 保序且去重，重复声明不会渲染两次", () => {
    const names = resolve(["stacks", "base", "stacks"]).map(plugin => plugin.name)
    assert.deepEqual(names, ["stacks", "base"])
  })

  test("未知插件报错并列出可用项", () => {
    assert.throws(() => resolve(["nope"]), /未知插件: nope（可用: base, calendar, stacks）/)
  })
})

describe("高度契约", () => {
  // 本项目不用 Puppeteer 实测高度，总高由插件声明值累加而来。
  // 若声明高度与 partial 实际高度不符，卡片会出现空白或裁切，本地还不易察觉，
  // 因此这里直接比对两者 —— 这是最容易被改坏、也最值得守住的一条约定。
  for (const [name, plugin] of Object.entries(registry)) {
    test(`${name}: partial 的高度与 height(data) 一致`, async () => {
      const data = await prepare(plugin)
      const { html, height } = await renderPartial({ template: "classic", plugin, data })

      assert.ok(height > 0, `高度必须为正数，收到 ${height}`)
      const declared = /^<section\b[^>]*\bstyle="height:(\d+(?:\.\d+)?)px/.exec(html.trim())
      assert.ok(declared, `partial 未显式声明高度（不要用 auto）: ${html.trim().slice(0, 80)}`)
      assert.equal(declared[1], String(height))
      assert.ok(!html.includes("<%"), "EJS 标签未渲染完")
    })
  }
})

describe("base 插件", () => {
  const base = registry.base

  test("整理用户信息，统计数字已格式化", async () => {
    const data = await prepare(base)
    assert.equal(data.login, "someone")
    assert.equal(data.name, "someone")
    assert.equal(data.meta, "@cnb · Shenzhen, China · https://cnb.cool")
    assert.match(data.joined, /^\d{4}-\d{2}-\d{2}$/)
    assert.ok(data.avatar.startsWith("data:"))
    assert.deepEqual(data.stats, [
      { label: "followers", value: "128" },
      { label: "following", value: "64" },
      { label: "repositories", value: "30" },
      { label: "stars", value: "512" },
      { label: "groups", value: "3" },
    ])
    assert.equal(base.height(data), 180)
  })

  test("inline_avatar 关闭时保留原始地址", async () => {
    const api = makeApi({ user: async () => ({ username: "x", avatar: "https://cdn.example.com/a.png" }) })
    const data = await prepare(base, { api, options: { inline_avatar: false } })
    assert.equal(data.avatar, "https://cdn.example.com/a.png")
  })

  test("头像拉取失败时回退占位图，不影响渲染", async () => {
    const api = makeApi({ user: async () => ({ username: "x", avatar: "https://cdn.example.com/404" }) })
    const data = await prepare(base, { api })
    assert.ok(data.avatar.startsWith("data:image/svg+xml;base64,"))
  })

  test("接口缺字段时给出安全默认值，不出现 undefined / Invalid Date", async () => {
    const api = makeApi({ user: async () => ({ username: "x" }) })
    const data = await prepare(base, { api })
    assert.equal(data.name, "x")
    assert.equal(data.bio, "")
    assert.equal(data.meta, "")
    assert.equal(data.joined, "")
    assert.equal(data.verified, false)
    assert.equal(data.stats.length, 5)
    assert.deepEqual([...new Set(data.stats.map(stat => stat.value))], ["0"])
  })

  test("大数字按缩写展示", async () => {
    const api = makeApi({ user: async () => ({ username: "x", follower_count: 12345 }) })
    const data = await prepare(base, { api })
    assert.equal(data.stats[0].value, "12.3k")
  })
})

describe("calendar 插件", () => {
  const calendar = registry.calendar
  const yesterday = dateKey(-1)
  const dashed = `${yesterday.slice(0, 4)}-${yesterday.slice(4, 6)}-${yesterday.slice(6, 8)}`

  test("补齐缺失日期，接口只返回有活动的那天也能算出整片网格", async () => {
    const api = makeApi({ calendar: async () => ({ [yesterday]: { commit_count: 5 } }) })
    const data = await prepare(calendar, { api, options: { limit: 2 } })

    assert.equal(data.grid.length, 2)
    assert.equal(data.grid[0].length, 7)
    assert.equal(data.total, 5)
    assert.equal(data.activeDays, 1)
    // 网格覆盖 14 天，未来日期（本周今天之后）留空，其余全部补零
    const cells = data.grid.flat()
    assert.equal(cells.length, 14)
    const future = cells.filter(cell => cell.future)
    assert.ok(future.length <= 6, `未来日期最多 6 天，收到 ${future.length}`)
    assert.ok(future.every(cell => cell.value === 0))
    assert.equal(cells.filter(cell => cell.value === 5).length, 1)
    assert.ok(cells.every(cell => /^\d{8}$/.test(cell.key)))
  })

  test("metric=all 汇总各类活跃", async () => {
    const api = makeApi({ calendar: async () => ({ [yesterday]: { commit_count: 1, valid_cr_count: 2, score: 9 } }) })
    const commits = await prepare(calendar, { api, options: { metric: "commits", limit: 2 } })
    const all = await prepare(calendar, { api, options: { metric: "all", limit: 2 } })
    assert.equal(commits.total, 1)
    assert.equal(all.total, 3)
    assert.equal(all.metric, "all")
  })

  test("metric 取值非法时在参数解析期就失败（由 index 隔离为告警）", () => {
    assert.throws(
      () => pluginOptions(calendar, { PLUGIN_CALENDAR_METRIC: "bogus" }),
      /calendar\.metric 取值无效: "bogus"（可选: commits, pr, issues, score, all）/,
    )
  })

  test("日历为空对象时不报错（历史年份会返回空）", async () => {
    const data = await prepare(calendar, { api: makeApi({ calendar: async () => ({}) }), options: { limit: 2 } })
    assert.equal(data.total, 0)
    assert.equal(data.activeDays, 0)
    assert.ok(data.grid.length > 0)
  })

  test("接口 key 带连字符也能识别", async () => {
    const api = makeApi({ calendar: async () => ({ [dashed]: { commit_count: 3 } }) })
    const data = await prepare(calendar, { api, options: { limit: 2 } })
    assert.equal(data.total, 3)
  })

  test("格子边长在 [5,12] 内自适应，列数不超过一整年", async () => {
    for (const width of [320, 480, 1000]) {
      const data = await prepare(calendar, { width })
      assert.ok(data.cell >= 5 && data.cell <= 12, `width=${width} 时 cell=${data.cell} 超出范围`)
      assert.ok(data.columns > 0 && data.columns <= 53)
    }
  })

  test("limit 限制列数", async () => {
    const data = await prepare(calendar, { options: { limit: 12 } })
    assert.equal(data.columns, 12)
    assert.equal(data.grid.length, 12)
  })
})

describe("stacks 插件", () => {
  const stacks = registry.stacks
  const repo = (language, color = "#000000", second = "", secondColor = "") => ({
    name: "repo", path: "u/repo", description: "",
    languages: { language, color },
    second_languages: { language: second, color: secondColor },
    star_count: 0, fork_count: 0, web_url: "https://cnb.cool",
  })

  const repos = [
    repo("Go", "#00ADD8", "TypeScript", "#3178c6"),
    repo("Go", "#00ADD8"),
    repo("", ""),                       // 主语言为空，应被忽略
    repo("", "", "Rust", "#dea584"),    // 只有次语言
    repo("Python", "#3572A5"),
  ]

  test("按仓库数加权统计，过滤空语言", async () => {
    const data = await prepare(stacks, { api: makeApi({ repos: async () => repos }) })
    assert.deepEqual(data.stacks.map(item => item.name), ["Go", "Python", "Rust", "TypeScript"])
    assert.deepEqual(data.stacks.map(item => item.count), [2, 1, 0.5, 0.5])
    assert.equal(data.scanned, 5)
  })

  test("占比之和为 100%", async () => {
    const data = await prepare(stacks, { api: makeApi({ repos: async () => repos }) })
    const sum = data.stacks.reduce((total, item) => total + item.percent, 0)
    assert.ok(Math.abs(sum - 100) < 1e-6, `占比之和为 ${sum}`)
  })

  test("超出 limit 的合并为 Other，避免显示条数与实际不符", async () => {
    const data = await prepare(stacks, { api: makeApi({ repos: async () => repos }), options: { limit: 2 } })
    assert.deepEqual(data.stacks.map(item => item.name), ["Go", "Python", "Other"])
    assert.equal(data.stacks[2].count, 1)
  })

  test("include_second 关闭时不计入次语言", async () => {
    const data = await prepare(stacks, {
      api: makeApi({ repos: async () => repos }),
      options: { include_second: false },
    })
    assert.deepEqual(data.stacks.map(item => item.name), ["Go", "Python"])
  })

  test("空仓库列表时高度只含标题，不产生负数", async () => {
    const data = await prepare(stacks, { api: makeApi({ repos: async () => [] }) })
    assert.deepEqual(data.stacks, [])
    assert.equal(stacks.height(data), 40)
  })

  test("高度随展示行数变化", async () => {
    const api = makeApi({ repos: async () => repos })
    const full = stacks.height(await prepare(stacks, { api }))
    const limited = stacks.height(await prepare(stacks, { api, options: { limit: 2 } }))
    // 每多一行（22 + 2 间距）高度增加 24
    assert.equal(full - limited, 24)
  })
})
