import assert from "node:assert/strict"
import { describe, test } from "node:test"

import * as utils from "../src/utils.ts"
import type { Api, Person, Repo } from "../src/api.ts"
import { pluginOptions } from "../src/inputs.ts"
import { available, registry, resolve } from "../src/plugins/index.ts"
import { listTemplates, renderPartial } from "../src/renderer.ts"
import type { Plugin } from "../src/types.ts"
import { dateKey, defaultOptions, makeApi } from "./helpers.ts"

// 顶层 await：describe 回调是同步的，拿不到异步结果；
// 放在模块顶层，新增模板后用例会自动覆盖，无需改测试。
const TEMPLATES = await listTemplates()

const config = { username: "someone", width: 480, timeout: 5000 }
const prepare = (
  plugin: Plugin,
  { api = makeApi(), options = {}, width = 480 }: { api?: Api; options?: Record<string, unknown>; width?: number } = {},
) =>
  plugin.prepare({ api, config: { ...config, width }, utils, options: { ...defaultOptions(plugin), ...options } })

describe("people 插件", () => {
  const people = registry.people
  const person = (username: string, nickname = username): Person => ({
    username, nickname, is_following: true, freeze: false,
  })

  test("计数取用户接口，列表长度只作兜底", async () => {
    const api = makeApi({
      user: async () => ({ username: "x", follower_count: 128, follow_count: 64 }),
      followers: async () => [person("a")],
      following: async () => [person("b")],
    })
    const data = await prepare(people, { api })

    assert.equal(data.followers, 128)
    assert.equal(data.following, 64)
    assert.equal(data.mutual, 0)
  })

  test("用户接口取不到时回退列表长度，不让整个插件消失", async () => {
    const api = makeApi({
      user: async () => ({ username: "" }),
      followers: async () => [person("a"), person("b")],
      following: async () => [person("c")],
    })
    const data = await prepare(people, { api })

    assert.equal(data.followers, 2)
    assert.equal(data.following, 1)
  })

  test("互关按两边集合的交集判定", async () => {
    const api = makeApi({
      followers: async () => [person("a"), person("b"), person("c")],
      following: async () => [person("b"), person("c"), person("d")],
    })
    const data = await prepare(people, { api, options: { source: ["mutual"] } })

    assert.deepEqual(data.rows.map((row: { login: string }) => row.login), ["b", "c"])
    assert.equal(data.mutual, 2)
    assert.ok(data.rows.every((row: { mutual: boolean }) => row.mutual))
  })

  test("source 决定顺序，跨来源去重", async () => {
    const api = makeApi({
      followers: async () => [person("a"), person("b")],
      following: async () => [person("b"), person("d")],
    })
    const data = await prepare(people, { api, options: { source: ["following", "followers"], limit: 10 } })

    // following 的 b、d 先出现，followers 里的 b 已出现过则跳过
    assert.deepEqual(data.rows.map((row: { login: string }) => row.login), ["b", "d", "a"])
  })

  test("limit 为 0 时不展开列表，改用提示行", async () => {
    const api = makeApi({ followers: async () => [person("a")] })
    const data = await prepare(people, { api, options: { limit: 0 } })

    assert.deepEqual(data.rows, [])
    // 内边距 8*2 + 标题 24 + 提示行 20
    assert.equal(people.height(data), 60)
    const { html } = await renderPartial({ template: "classic", plugin: people, data })
    assert.match(html, /No people to show/)
  })

  test("昵称与用户名做了 HTML 转义", async () => {
    const api = makeApi({ followers: async () => [person("<script>alert(1)</script>")] })
    const data = await prepare(people, { api, options: { source: ["followers"] } })
    const { html } = await renderPartial({ template: "classic", plugin: people, data })

    assert.ok(html.includes("&lt;script&gt;"))
    assert.ok(!html.includes("<script>"))
  })

  test("source 含无效项时在参数解析期报错", () => {
    assert.throws(
      () => pluginOptions(people, { PLUGIN_PEOPLE_SOURCE: "followers,bogus" }),
      /people\.source 含有无效项: "bogus"/,
    )
  })
})

describe("pinned 插件", () => {
  const pinned = registry.pinned
  const repo = (name: string, { stars = 0, forks = 0, language = "", color = "", license = "MIT", description = "" }: { stars?: number; forks?: number; language?: string; color?: string; license?: string; description?: string } = {}): Repo => ({
    name,
    path: `u/${name}`,
    description,
    license,
    languages: { language, color },
    second_languages: { language: "", color: "" },
    star_count: stars,
    fork_count: forks,
    open_issue_count: 0,
    web_url: "https://cnb.cool",
  })

  test("原样展示置顶仓库，不做重排", async () => {
    // 置顶顺序是用户手动安排的意图，按 star 数重排会覆盖掉它
    const repos = [repo("first", { stars: 1 }), repo("second", { stars: 99 })]
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => repos }) })
    assert.deepEqual(data.repos.map((item: { name: string }) => item.name), ["first", "second"])
    assert.equal(data.total, 2)
  })

  test("整理仓库字段，数字已格式化", async () => {
    const repos = [repo("metrics", { stars: 1234, forks: 5, language: "JavaScript", color: "#f1e05a", license: "MIT", description: "a card" })]
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => repos }) })
    assert.deepEqual(data.repos[0], {
      name: "metrics",
      description: "a card",
      language: "JavaScript",
      color: "#f1e05a",
      license: "MIT",
      stars: "1.2k",
      forks: "5",
      issues: 0,
    })
  })

  test("limit 限制条数，0 表示全部", async () => {
    const repos = Array.from({ length: 5 }, (_, i) => repo(`r${i}`))
    const api = makeApi({ pinnedRepos: async () => repos })
    assert.equal((await prepare(pinned, { api })).repos.length, 3)          // 默认 3
    assert.equal((await prepare(pinned, { api, options: { limit: 2 } })).repos.length, 2)
    assert.equal((await prepare(pinned, { api, options: { limit: 0 } })).repos.length, 5)
  })

  test("description 关闭后行高变小，卡片更紧凑", async () => {
    const api = makeApi({ pinnedRepos: async () => [repo("a"), repo("b")] })
    const withDesc = await prepare(pinned, { api })
    const noDesc = await prepare(pinned, { api, options: { description: false } })

    assert.equal(withDesc.rowHeight, 34)
    assert.equal(noDesc.rowHeight, 18)
    // 每行差 16（34-18），2 行共差 32
    assert.equal(pinned.height(withDesc) - pinned.height(noDesc), 32)
  })

  test("无置顶仓库时展示提示行，高度不为 0", async () => {
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => [] }) })
    assert.deepEqual(data.repos, [])
    assert.equal(data.total, 0)
    assert.equal(pinned.height(data), 60) // 内边距 8*2 + 标题 24 + 提示行 20
    const { html } = await renderPartial({ template: "classic", plugin: pinned, data })
    assert.match(html, /No pinned repositories/)
  })

  test("语言色非法时回退默认色，不把原值插进 style 属性", async () => {
    const repos = [repo("x", { language: "Evil", color: "red;background:url(https://evil/x)" })]
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => repos }) })
    assert.equal(data.repos[0].color, "#8b949e")

    const { html } = await renderPartial({ template: "classic", plugin: pinned, data })
    assert.ok(!html.includes("evil"), "非法颜色不应进入产物")
  })

  test("仓库名与描述做了 HTML 转义", async () => {
    const repos = [repo("<script>alert(1)</script>", { description: "<img onerror=x>" })]
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => repos }) })
    const { html } = await renderPartial({ template: "classic", plugin: pinned, data })
    assert.ok(html.includes("&lt;script&gt;"))
    assert.ok(!html.includes("<script>"))
    assert.ok(!html.includes("<img onerror"))
  })
})

describe("插件注册表", () => {
  test("registry 的键与插件 name 一致（键决定 PLUGIN_PLUGINS 的取值）", () => {
    for (const [key, plugin] of Object.entries(registry)) {
      assert.equal(key, plugin.name)
    }
  })

  test("available 列出全部插件", () => {
    assert.deepEqual(available, ["base", "calendar", "contributions", "people", "pinned", "stacks", "stars"])
  })

  test("resolve 保序且去重，重复声明不会渲染两次", () => {
    const names = resolve(["stacks", "base", "stacks"]).map(plugin => plugin.name)
    assert.deepEqual(names, ["stacks", "base"])
  })

  test("未知插件报错并列出可用项", () => {
    // 不写死完整列表，否则每次新增插件都要改这条断言；顺序由上一用例锁定
    // 用 available 拼正则：新增插件时不必改这里，顺序变了也不会挂
    assert.throws(() => resolve(["nope"]), new RegExp(`未知插件: nope（可用: ${available.join(", ")}）`))
  })
})

describe("高度契约", () => {
  // 本项目不用 Puppeteer 实测高度，总高由插件声明值累加而来。
  // 若声明高度与 partial 实际高度不符，卡片会出现空白或裁切，本地还不易察觉，
  // 因此这里直接比对两者 —— 这是最容易被改坏、也最值得守住的一条约定。
  //
  // 遍历「全部模板 × 全部插件」：高度由**插件**声明，模板不能改，
  // 因此每个模板的 partial 都必须自己适配同一份声明值。
  // 这也正是「模板与插件解耦」要付出的代价，值得被断言锁住。
  for (const template of TEMPLATES) {
    for (const [name, plugin] of Object.entries(registry)) {
      test(`${template} / ${name}: partial 的高度与 height(data) 一致`, async () => {
        const data = await prepare(plugin)
        const { html, height } = await renderPartial({ template, plugin, data })

        assert.ok(height > 0, `高度必须为正数，收到 ${height}`)
        const declared = /^<section\b[^>]*\bstyle="height:(\d+(?:\.\d+)?)px/.exec(html.trim())
        assert.ok(declared, `${template} 的 partial 未显式声明高度（不要用 auto）: ${html.trim().slice(0, 80)}`)
        assert.equal(declared[1], String(height))
        assert.ok(!html.includes("<%"), "EJS 标签未渲染完")
      })
    }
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
    // 内边距 8*2 + 头像区 104 + 统计区 52
    assert.equal(base.height(data), 180)
  })

  test("sections 关闭 stats 后不再渲染统计，高度相应减少", async () => {
    const full = await prepare(base)
    const noStats = await prepare(base, { options: { sections: ["avatar"] } })

    assert.deepEqual(noStats.stats, [])
    assert.equal(noStats.showStats, false)
    assert.equal(full.showStats, true)
    // 统计区的完整代价 = margin-top 8 + 高度 52
    assert.equal(base.height(full) - base.height(noStats), 60)

    const { html } = await renderPartial({ template: "classic", plugin: base, data: noStats })
    assert.ok(!html.includes("base-stats"))
  })

  test("sections 关闭 avatar 后改用纯文本布局", async () => {
    const data = await prepare(base, { options: { sections: ["stats"] } })

    assert.equal(data.showAvatar, false)
    assert.equal(data.showStats, true)
    // 无头像时高度不再含 104px 的头像区
    assert.ok(base.height(data) < 180)

    const { html } = await renderPartial({ template: "classic", plugin: base, data })
    assert.ok(!html.includes("base-avatar"))
    assert.match(html, /base-identity/)
  })

  test("两个区块都关闭时仍渲染身份信息，不产生空卡片", async () => {
    const data = await prepare(base, { options: { sections: [] } })
    assert.equal(data.showAvatar, false)
    assert.equal(data.showStats, false)
    assert.ok(base.height(data) > 0)

    const { html } = await renderPartial({ template: "classic", plugin: base, data })
    assert.match(html, /base-identity/)
  })

  test("sections 重复声明不会重复计高", async () => {
    const once = await prepare(base, { options: { sections: ["avatar"] } })
    const twice = await prepare(base, { options: { sections: ["avatar", "avatar"] } })
    assert.equal(base.height(once), base.height(twice))
  })

  test("sections 含无效项时在参数解析期报错", () => {
    assert.throws(
      () => pluginOptions(base, { PLUGIN_BASE_SECTIONS: "avatar,bogus" }),
      /base\.sections 含有无效项: "bogus"（可选: avatar, stats）/,
    )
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
    assert.deepEqual([...new Set(data.stats.map((stat: { value: string }) => stat.value))], ["0"])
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
    const future = cells.filter((cell: { future: boolean }) => cell.future)
    assert.ok(future.length <= 6, `未来日期最多 6 天，收到 ${future.length}`)
    assert.ok(future.every((cell: { value: number }) => cell.value === 0))
    assert.equal(cells.filter((cell: { value: number }) => cell.value === 5).length, 1)
    assert.ok(cells.every((cell: { key: string }) => /^\d{8}$/.test(cell.key)))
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

describe("stars 插件", () => {
  const stars = registry.stars
  const repo = (over: Partial<Repo> = {}): Repo => ({
    name: "starred",
    path: "upstream/starred",
    star_count: 1,
    languages: { language: "Go", color: "#00ADD8" },
    ...over,
  })
  const paths = (data: { repos: Array<{ path: string }> }): string[] => data.repos.map(item => item.path)

  test("展示 path 而非 name，因为 owner 通常是别人", async () => {
    const api = makeApi({ starredRepos: async () => [repo({ name: "ignored", path: "other/repo" })] })
    const data = await prepare(stars, { api })

    assert.equal(data.repos[0].path, "other/repo")
  })

  test("path 缺失时回退 name", async () => {
    const api = makeApi({ starredRepos: async () => [repo({ path: "" })] })
    const data = await prepare(stars, { api })

    assert.equal(data.repos[0].path, "starred")
  })

  test("recent 按 star_time 倒序，缺该字段的排在最后", async () => {
    const api = makeApi({
      starredRepos: async () => [
        repo({ path: "a/1", star_time: "2024-01-01T00:00:00Z" }),
        repo({ path: "b/2" }),
        repo({ path: "c/3", star_time: "2024-06-01T00:00:00Z" }),
      ],
    })
    const data = await prepare(stars, { api })

    assert.deepEqual(paths(data), ["c/3", "a/1", "b/2"])
  })

  test("sort 为 stars 时按 star 数倒序", async () => {
    const api = makeApi({
      starredRepos: async () => [
        repo({ path: "a/1", star_count: 3 }),
        repo({ path: "b/2", star_count: 1200 }),
        repo({ path: "c/3", star_count: 40 }),
      ],
    })
    const data = await prepare(stars, { api, options: { sort: "stars" } })

    assert.deepEqual(paths(data), ["b/2", "c/3", "a/1"])
    assert.equal(data.repos[0].stars, utils.formatNumber(1200))
  })

  test("limit 截断，总数仍按接口返回统计", async () => {
    const api = makeApi({ starredRepos: async () => [repo(), repo(), repo()] })
    const data = await prepare(stars, { api, options: { limit: 2 } })

    assert.equal(data.shown, 2)
    assert.equal(data.total, 3)
    // 内边距 8*2 + 标题 24 + 两行 × (22 + 2)
    assert.equal(stars.height(data), 88)
  })

  test("语言颜色过白名单，非法值回退", async () => {
    const api = makeApi({
      starredRepos: async () => [repo({ languages: { language: "Go", color: "red; background:url(x)" } })],
    })
    const data = await prepare(stars, { api })

    assert.equal(data.repos[0].color, "#8b949e")
  })

  test("limit 为 0 时不展开列表，改用提示行", async () => {
    const api = makeApi({ starredRepos: async () => [repo()] })
    const data = await prepare(stars, { api, options: { limit: 0 } })

    assert.deepEqual(data.repos, [])
    // 内边距 8*2 + 标题 24 + 提示行 20
    assert.equal(stars.height(data), 60)
    const { html } = await renderPartial({ template: "classic", plugin: stars, data })
    assert.match(html, /No starred repositories/)
  })

  test("仓库路径做了 HTML 转义", async () => {
    const api = makeApi({ starredRepos: async () => [repo({ path: "<script>alert(1)</script>" })] })
    const data = await prepare(stars, { api })
    const { html } = await renderPartial({ template: "classic", plugin: stars, data })

    assert.ok(html.includes("&lt;script&gt;"))
    assert.ok(!html.includes("<script>"))
  })

  test("sort 非法取值在参数解析期报错", () => {
    assert.throws(
      () => pluginOptions(stars, { PLUGIN_STARS_SORT: "bogus" }),
      /stars\.sort 取值无效: "bogus"/,
    )
  })
})

describe("stacks 插件", () => {
  const stacks = registry.stacks
  const repo = (language: string, color = "#000000", second = "", secondColor = ""): Repo => ({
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
    assert.deepEqual(data.stacks.map((item: { name: string }) => item.name), ["Go", "Python", "Rust", "TypeScript"])
    assert.deepEqual(data.stacks.map((item: { count: number }) => item.count), [2, 1, 0.5, 0.5])
    assert.equal(data.scanned, 5)
  })

  test("占比之和为 100%", async () => {
    const data = await prepare(stacks, { api: makeApi({ repos: async () => repos }) })
    const sum = data.stacks.reduce((total: number, item: { percent: number }) => total + item.percent, 0)
    assert.ok(Math.abs(sum - 100) < 1e-6, `占比之和为 ${sum}`)
  })

  test("超出 limit 的合并为 Other，避免显示条数与实际不符", async () => {
    const data = await prepare(stacks, { api: makeApi({ repos: async () => repos }), options: { limit: 2 } })
    assert.deepEqual(data.stacks.map((item: { name: string }) => item.name), ["Go", "Python", "Other"])
    assert.equal(data.stacks[2].count, 1)
  })

  test("include_second 关闭时不计入次语言", async () => {
    const data = await prepare(stacks, {
      api: makeApi({ repos: async () => repos }),
      options: { include_second: false },
    })
    assert.deepEqual(data.stacks.map((item: { name: string }) => item.name), ["Go", "Python"])
  })

  test("语言色非法时回退默认色，不把原值插进 style 属性", async () => {
    const api = makeApi({ repos: async () => [repo("Evil", "red;background:url(https://evil/x)")] })
    const data = await prepare(stacks, { api })

    assert.equal(data.stacks[0].color, "#8b949e")
    const { html } = await renderPartial({ template: "classic", plugin: stacks, data })
    assert.ok(!html.includes("evil"), "非法颜色不应进入产物")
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
