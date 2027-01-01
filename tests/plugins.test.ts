import assert from "node:assert/strict"
import { describe, test } from "node:test"

import * as utils from "../src/utils.ts"
import type { Activities, ActivityRepoEntry, Api, Person, Repo } from "../src/api.ts"
import { pluginOptions } from "../src/inputs.ts"
import { scaleFor } from "../src/layout.ts"
import { available, registry, resolve } from "../src/plugins/index.ts"
import { listTemplates, renderPartial } from "../src/renderer.ts"
import type { Plugin } from "../src/types.ts"
import { captureConsole, dateKey, defaultOptions, makeApi } from "./helpers.ts"

// 顶层 await：describe 回调是同步的，拿不到异步结果；
// 放在模块顶层，新增模板后用例会自动覆盖，无需改测试。
const TEMPLATES = await listTemplates()

const config = { username: "someone", width: 480, timeout: 5000 }
const prepare = (
  plugin: Plugin,
  {
    api = makeApi(),
    options = {},
    width = 480,
    platform,
  }: { api?: Api; options?: Record<string, unknown>; width?: number; platform?: "cnb" | "github" } = {},
) =>
  plugin.prepare({ api, config: { ...config, width, platform }, utils, options: { ...defaultOptions(plugin), ...options } })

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
    // 内边距 8*2 + 标题 24 + 提示行 24
    assert.equal(people.height(data), 64)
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
  const repo = (name: string, { stars = 0, forks = 0, issues = 0, pulls = 0, language = "", color = "", license = "MIT", description = "", fork = false, created = "" }: { stars?: number; forks?: number; issues?: number; pulls?: number; language?: string; color?: string; license?: string; description?: string; fork?: boolean; created?: string } = {}): Repo => ({
    name,
    path: `u/${name}`,
    description,
    license,
    languages: { language, color },
    second_languages: { language: "", color: "" },
    star_count: stars,
    fork_count: forks,
    open_issue_count: issues,
    open_pull_request_count: pulls,
    is_fork: fork,
    created_at: created,
    web_url: "https://cnb.cool",
  })

  test("原样展示置顶仓库，不做重排", async () => {
    // 置顶顺序是用户手动安排的意图，按 star 数重排会覆盖掉它
    const repos = [repo("first", { stars: 1 }), repo("second", { stars: 99 })]
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => repos }) })
    assert.deepEqual(data.repos.map((item: { label: string }) => item.label), ["first", "second"])
    assert.equal(data.total, 2)
  })

  test("整理仓库字段，数字已格式化", async () => {
    const repos = [repo("metrics", { stars: 1234, forks: 5, issues: 7, pulls: 2, language: "JavaScript", color: "#f1e05a", license: "MIT", description: "a card", created: "2026-01-02" })]
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => repos }) })
    assert.deepEqual(data.repos[0], {
      label: "metrics",
      description: "a card",
      language: "JavaScript",
      color: "#f1e05a",
      license: "MIT",
      stars: "1.23k",
      forks: "5",
      issues: "7",
      pulls: "2",
      fork: false,
      date: "2 Jan 2026",
      dateLabel: "created",
      height: 56,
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
    const api = makeApi({ pinnedRepos: async () => [repo("a", { description: "x" }), repo("b", { description: "y" })] })
    const withDesc = await prepare(pinned, { api })
    const noDesc = await prepare(pinned, { api, options: { description: false } })

    assert.equal(withDesc.repos[0].height, 56)
    assert.equal(noDesc.repos[0].height, 40)
    // 每行差 16（56-40），2 行共差 32
    assert.equal(pinned.height(withDesc) - pinned.height(noDesc), 32)
  })

  test("仓库没有描述时走无描述分支，不留空行", async () => {
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => [repo("a")] }) })
    assert.equal(data.repos[0].description, "")
    assert.equal(data.repos[0].height, 40)
  })

  test("无置顶仓库时展示提示行，高度不为 0", async () => {
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => [] }) })
    assert.deepEqual(data.repos, [])
    assert.equal(data.total, 0)
    assert.equal(pinned.height(data), 64) // 内边距 8*2 + 标题 24 + 提示行 24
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

  test("元数据行带语言色点（真实语言色）与 license", async () => {
    const repos = [repo("metrics", { stars: 12, forks: 3, language: "JavaScript", color: "#f1e05a", license: "MIT" })]
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => repos }) })
    const { html } = await renderPartial({ template: "classic", plugin: pinned, data })

    assert.match(html, /fill="#f1e05a"/)
    assert.ok(html.includes("JavaScript"))
    assert.ok(html.includes("MIT"))
  })

  test("计数行带上游 .infos 的六项：语言 / license / ★ / fork / issue / PR，数字走同一套格式化", async () => {
    const repos = [repo("metrics", { stars: 12, forks: 3, issues: 1234, pulls: 2, language: "JavaScript", color: "#f1e05a", license: "MIT" })]
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => repos }) })
    const { html } = await renderPartial({ template: "classic", plugin: pinned, data })

    assert.match(html, /<text[^>]*>12<\/text>/)
    assert.match(html, /<text[^>]*>3<\/text>/)
    assert.match(html, /<text[^>]*>1\.23k<\/text>/)
    assert.match(html, /<text[^>]*>2<\/text>/)
  })

  test("计数为 0 也照画（上游四项计数不做零值省略）", async () => {
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => [repo("metrics")] }) })
    const { html } = await renderPartial({ template: "classic", plugin: pinned, data })

    assert.match(html, /<text[^>]*>0<\/text>/)
  })

  test("拿不到精确值的计数不画：GitHub REST 的 open_issues_count 含 PR，补齐前不当 issue 数", async () => {
    const repos = [{ ...repo("metrics"), open_issue_count: 9, open_pull_request_count: undefined, issue_count_includes_prs: true }]
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => repos }) })
    assert.equal(data.repos[0].issues, undefined)
    assert.equal(data.repos[0].pulls, undefined)

    const { html } = await renderPartial({ template: "classic", plugin: pinned, data })
    assert.ok(!/<text[^>]*>9<\/text>/.test(html), html)
  })

  test("fork 仓库的标题行换用 fork 图标（is_fork 只有 GitHub GraphQL 给得出）", async () => {
    const data = await prepare(pinned, { api: makeApi({ pinnedRepos: async () => [repo("metrics", { fork: true })] }) })
    assert.equal(data.repos[0].fork, true)

    const { html } = await renderPartial({ template: "classic", plugin: pinned, data })
    // repo 字形的路径特征串：fork 行不应再出现
    assert.ok(!html.includes("M2 2.5A2.5 0 0 1 4.5 0h8.75"), html)
  })
})

describe("插件注册表", () => {
  test("registry 的键与插件 name 一致（键决定 PLUGIN_PLUGINS 的取值）", () => {
    for (const [key, plugin] of Object.entries(registry)) {
      assert.equal(key, plugin.name)
    }
  })

  test("available 列出全部插件", () => {
    assert.deepEqual(available, [
      "base", "achievements", "activity", "calendar", "contributions", "groups",
      "habits", "people", "pinned", "repositories", "score", "stacks", "stars", "steam", "streaks",
    ])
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
        // classic 模板是纯 SVG，用 <g data-height="N">；terminal 仍是 <section style="height:Npx">
        const declared = /^<(?:g|section)\b[^>]*\b(?:data-height="(\d+(?:\.\d+)?)"|style="height:(\d+(?:\.\d+)?)px)/.exec(html.trim())
        assert.ok(declared, `${template} 的 partial 未显式声明高度（不要用 auto）: ${html.trim().slice(0, 80)}`)
        assert.equal(declared[1] ?? declared[2], String(height))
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
    assert.match(data.joined, /^\d{1,2} [A-Z][a-z]{2} \d{4}$/)
    // classic 用带图标的元信息项：站点去掉协议，joined 单独成项
    assert.deepEqual(data.metaFields.map((field: { icon: string; text: string }) => field.icon), [
      "organization", "location", "link", "calendar",
    ])
    assert.equal(data.metaFields[2].text, "cnb.cool")
    assert.match(data.metaFields[3].text, /^joined \d{1,2} [A-Z][a-z]{2} \d{4}$/)
    // 行分组由插件按可用宽度算好：mock 的四项里前 3 项放得下同一行
    assert.deepEqual(data.metaRows.map((row: unknown[]) => row.length), [3, 1])
    assert.ok(data.avatar.startsWith("data:"))
    assert.deepEqual(data.stats, [
      { label: "followers", value: "128" },
      { label: "following", value: "64" },
      { label: "repositories", value: "30" },
      { label: "stars", value: "512" },
      { label: "groups", value: "3" },
    ])
    // 内边距 8*2 + 身份区 133（昵称 26 + 用户名 18.2 + 简介两行 36.4 + 元信息两行 42 + 间距 10）+ 统计区 54（margin 8 + 46）
    assert.equal(base.height(data), 203)
  })

  test("GitHub 平台把团队计数标成 organizations", async () => {
    const data = await prepare(base, { platform: "github" })
    assert.deepEqual(data.stats.at(-1), { label: "organizations", value: "3" })
  })

  test("GitHub 侧三项身份区元信息：接口给了才渲染，缺席时不占行", async () => {
    const api = makeApi({
      user: async () => ({
        username: "x",
        hireable: true,
        twitter: "octocat",
        contributed_repo_count: 1200,
        created_at: "2019-01-01T00:00:00Z",
      }),
    })
    const data = await prepare(base, { api })

    assert.deepEqual(data.metaFields.map((field: { icon: string; text: string }) => field.icon), [
      "check", "message-square", "repo", "calendar",
    ])
    assert.equal(data.metaFields[0].text, "Available for hire")
    assert.equal(data.metaFields[1].text, "@octocat")
    assert.equal(data.metaFields[2].text, "Contributed to 1.20k repositories")

    // CNB 侧三项字段缺席 → 只有原来的四项，不拿默认值冒充
    const plain = await prepare(base)
    assert.deepEqual(plain.metaFields.map((field: { icon: string }) => field.icon), [
      "organization", "location", "link", "calendar",
    ])
  })

  test("元信息按可用宽度流式换行：短项并排、长项独占一行，计数不再被截断", async () => {
    const api = makeApi({
      user: async () => ({
        username: "x",
        company: "SOU",
        location: "中国",
        site: "https://h1s97x.cloud",
        hireable: true,
        contributed_repo_count: 69,
        created_at: "2019-01-01T00:00:00Z",
      }),
    })
    const data = await prepare(base, { api })

    // 有头像时文字列可用 264 设计像素：公司 / 所在地 / 站点并成一行，长项各自独占一行
    assert.deepEqual(data.metaRows.map((row: unknown[]) => row.length), [3, 1, 1, 1])
    assert.equal(data.metaRows[2][0].text, "Contributed to 69 repositories")
    // 身份区 = 昵称 26 + 间距 2 + 用户名 18.2 + 块间距 6 + 元信息 4 行（4×20 + 3×2）= 138.2 → 139
    assert.equal(data.blockHeight, 139)
    assert.equal(base.height(data), 16 + 139 + 54)

    const { html } = await renderPartial({ template: "classic", plugin: base, data })
    // 整句渲染出来，不再被腰斩成 "Contributed to …"（旧版每行两项各占一半）
    assert.ok(html.includes("Contributed to 69 repositories"))
    assert.ok(!html.includes("Contributed to …"))
  })

  test("sections 关闭 stats 后不再渲染统计，高度相应减少", async () => {
    const full = await prepare(base)
    const noStats = await prepare(base, { options: { sections: ["avatar"] } })

    assert.deepEqual(noStats.stats, [])
    assert.equal(noStats.showStats, false)
    assert.equal(full.showStats, true)
    // 统计区的完整代价 = margin-top 8 + 高度 46
    assert.equal(base.height(full) - base.height(noStats), 54)

    const { html } = await renderPartial({ template: "classic", plugin: base, data: noStats })
    assert.ok(!html.includes("base-stats"))
  })

  test("sections 关闭 avatar 后改用纯文本布局", async () => {
    const data = await prepare(base, { options: { sections: ["stats"] } })

    assert.equal(data.showAvatar, false)
    assert.equal(data.showStats, true)
    // 身份区按真实行高预留：昵称 26 + 用户名 18.2 + 简介两行 36.4 + 元信息两行 42 + 间距 10 = 132.6
    // 文字行超过 104 时，有无头像都一样高（头像只是把身份区垫到至少 104）
    assert.equal(data.blockHeight, 133)
    assert.equal(base.height(data), 203)

    const { html } = await renderPartial({ template: "classic", plugin: base, data })
    assert.ok(!html.includes("base-avatar"))
    assert.match(html, /base-identity/)
  })

  test("有头像时身份区固定占位，统计条不会压到文字行上", async () => {
    // GitHub 侧常常没有 bio，但元信息行一定在（joined）：行数少也不能把统计条提前
    const api = makeApi({
      user: async () => ({
        username: "x",
        company: "SDN",
        location: "中国",
        site: "https://h1s97x.cloud",
        created_at: "2019-01-01T00:00:00Z",
      }),
    })
    const data = await prepare(base, { api })

    assert.equal(data.bio, "")
    assert.equal(data.blockHeight, 104)

    const { html } = await renderPartial({ template: "classic", plugin: base, data })
    // 统计分隔线落在身份区之下：TOP 8 + 身份区 104 + 间距 8 = 120
    assert.match(html, /<line[^>]*y1="120"[^>]*y2="120"/)
  })

  test("无头像时身份区按真实行高预留：昵称 + 用户名 + 元信息", async () => {
    const api = makeApi({ user: async () => ({ username: "x", created_at: "2019-01-01T00:00:00Z" }) })
    const data = await prepare(base, { api, options: { sections: ["stats"] } })

    // 昵称 26 + 间距 2 + 用户名 18.2 + 块间距 6 + 元信息一行 20 = 72.2 → 73
    assert.equal(data.blockHeight, 73)
    assert.equal(base.height(data), 16 + 73 + 54)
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
    assert.deepEqual(data.metaFields, [])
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

  test("列数按输出像素决定：480 宽排满一整年，实际格子不小于 4.5px", async () => {
    for (const width of [320, 390, 480, 1000]) {
      const data = await prepare(calendar, { width })
      const k = scaleFor(width)
      assert.ok(data.columns > 0 && data.columns <= 53, `width=${width} 时列数 ${data.columns} 超出范围`)
      assert.ok(data.cell * k >= 4.5 - 1e-6, `width=${width} 时实际格子 ${data.cell * k}px 小于 4.5px`)
      assert.ok(data.gap * k <= 2 + 1e-6, `width=${width} 时实际间距 ${data.gap * k}px 超过 2px`)
    }
    // 默认 480 宽：够排 53 周，格子按可用宽度撑满
    assert.equal((await prepare(calendar, { width: 480 })).columns, 53)
    // 窄卡片排不满一年时列数随之减少
    assert.ok((await prepare(calendar, { width: 320 })).columns < 53)
  })

  test("limit 限制列数", async () => {
    const data = await prepare(calendar, { options: { limit: 12 } })
    assert.equal(data.columns, 12)
    assert.equal(data.grid.length, 12)
  })

  test("GitHub 没有按天的 score 口径：降级为 all 并告警", async () => {
    const api = makeApi({ calendar: async () => ({ [yesterday]: { commit_count: 4 } }) })
    const { output, result } = await captureConsole(["warn"], () =>
      prepare(calendar, { api, platform: "github", options: { metric: "score", limit: 2 } }))

    assert.equal(result.metric, "all")
    assert.equal(result.metricLabel, "contributions")
    assert.equal(result.total, 4)
    assert.ok(output.some(line => line.includes("已降级为 all")), output.join("\n"))
  })

  test("数据源声明的 dailyMetrics 优先于平台判断", async () => {
    // 第三方适配器即使跑在 cnb 平台下，也只提供部分口径 —— 以声明为准
    const api = makeApi({
      calendar: async () => ({ [yesterday]: { commit_count: 2, score: 9 } }),
      capabilities: { dailyMetrics: ["commits", "all"] },
    })
    const data = await prepare(calendar, { api, options: { metric: "score", limit: 2 } })

    assert.equal(data.metric, "all")
    assert.equal(data.total, 2)
  })

  test("月份标签重叠时让位给后面的月份，越出右边界的标签不画", async () => {
    const data = await prepare(calendar)
    const months = [
      { column: 0, text: "Dec" },
      { column: 1, text: "Jan" },
      { column: 5, text: "Feb" },
      { column: data.columns - 1, text: "Mar" },
    ]
    const { html } = await renderPartial({ template: "classic", plugin: calendar, data: { ...data, months } })

    // 跨年周：Dec 只占几天且与 Jan 叠字，让位给 Jan
    assert.ok(!html.includes(">Dec<"), html)
    assert.ok(html.includes(">Jan<"), html)
    assert.ok(html.includes(">Feb<"), html)
    // 最后一列的标签会越出卡片右边界，不画
    assert.ok(!html.includes(">Mar<"), html)
  })

  test("图例的活跃天数只有 1 天时用单数", async () => {
    const api = makeApi({ calendar: async () => ({ [yesterday]: { commit_count: 5 } }) })
    const data = await prepare(calendar, { api, options: { limit: 2 } })
    const { html } = await renderPartial({ template: "classic", plugin: calendar, data })

    assert.equal(data.activeDays, 1)
    assert.ok(html.includes("1 active day"), html)
    assert.ok(!html.includes("active days"), html)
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
  const labels = (data: { repos: Array<{ label: string }> }): string[] => data.repos.map(item => item.label)

  test("展示 path 而非 name，因为 owner 通常是别人", async () => {
    const api = makeApi({ starredRepos: async () => [repo({ name: "ignored", path: "other/repo" })] })
    const data = await prepare(stars, { api })

    assert.equal(data.repos[0].label, "other/repo")
  })

  test("path 缺失时回退 name", async () => {
    const api = makeApi({ starredRepos: async () => [repo({ path: "" })] })
    const data = await prepare(stars, { api })

    assert.equal(data.repos[0].label, "starred")
  })

  test("标题行右侧是 starred 日期", async () => {
    const api = makeApi({ starredRepos: async () => [repo({ star_time: "2026-01-02T00:00:00Z" })] })
    const data = await prepare(stars, { api })

    assert.equal(data.repos[0].dateLabel, "starred")
    assert.equal(data.repos[0].date, "2 Jan 2026")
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

    assert.deepEqual(labels(data), ["c/3", "a/1", "b/2"])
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

    assert.deepEqual(labels(data), ["b/2", "c/3", "a/1"])
    assert.equal(data.repos[0].stars, utils.formatNumber(1200))
  })

  test("limit 截断，总数仍按接口返回统计", async () => {
    const api = makeApi({ starredRepos: async () => [repo(), repo(), repo()] })
    const data = await prepare(stars, { api, options: { limit: 2 } })

    assert.equal(data.shown, 2)
    assert.equal(data.total, 3)
    // 内边距 8*2 + 标题 24 + 两行 × (无描述 40 + 行距 6)
    assert.equal(stars.height(data), 132)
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
    // 内边距 8*2 + 标题 24 + 提示行 24
    assert.equal(stars.height(data), 64)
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
    // 每多一行（24 + 2 间距）高度增加 26
    assert.equal(full - limited, 26)
  })
})

/** 活跃详情的完整对象，避免每个用例都补齐 12 个顶层字段 */
const activities = (over: Partial<Activities> = {}): Activities => ({
  repo_count: 0,
  group_count: 0,
  pull_request_count: 0,
  issues_count: 0,
  commit_count: 0,
  code_review_count: 0,
  private_score: 0,
  repos: [],
  groups: [],
  commits: [],
  pull_requests: [],
  issues: [],
  code_reviews: [],
  ...over,
})

const activityRepo = (name: string, createAt: string): ActivityRepoEntry => ({
  create_at: createAt,
  detail: { name, path: `u/${name}`, languages: { language: "Go", color: "#00ADD8" }, star_count: 3 },
  exposed_repo_path: "",
  repo_unaccessible: false,
  visibility_level: "Public",
  freeze: false,
})

describe("repositories 插件", () => {
  const repositories = registry.repositories
  const repo = (name: string, { stars = 0, forks = 0, issues = 0, pulls = 0, language = "", color = "", description = "", updated = "" }: { stars?: number; forks?: number; issues?: number; pulls?: number; language?: string; color?: string; description?: string; updated?: string } = {}): Repo => ({
    name,
    path: `u/${name}`,
    description,
    languages: { language, color },
    second_languages: { language: "", color: "" },
    star_count: stars,
    fork_count: forks,
    open_issue_count: issues,
    open_pull_request_count: pulls,
    web_url: "https://cnb.cool",
    last_updated_at: updated,
  })

  test("sort=recent 时保持接口返回顺序，不做二次排序", async () => {
    const repos = [repo("newest", { updated: "2026-01-02" }), repo("older", { updated: "2026-01-01" })]
    const data = await prepare(repositories, { api: makeApi({ repos: async () => repos }) })
    assert.deepEqual(data.repos.map((item: { label: string }) => item.label), ["newest", "older"])
  })

  test("sort=stars 按 Star 数倒序", async () => {
    const repos = [repo("few", { stars: 1 }), repo("many", { stars: 99 })]
    const data = await prepare(repositories, {
      api: makeApi({ repos: async () => repos }),
      options: { sort: "stars" },
    })
    assert.deepEqual(data.repos.map((item: { label: string }) => item.label), ["many", "few"])
  })

  test("limit 截断，0 表示全部", async () => {
    const repos = Array.from({ length: 5 }, (_, i) => repo(`r${i}`))
    const api = makeApi({ repos: async () => repos })
    assert.equal((await prepare(repositories, { api })).repos.length, 5)
    assert.equal((await prepare(repositories, { api, options: { limit: 2 } })).repos.length, 2)
    assert.equal((await prepare(repositories, { api, options: { limit: 0 } })).repos.length, 5)
  })

  test("无仓库时给出提示行，高度不为 0", async () => {
    const data = await prepare(repositories, { api: makeApi({ repos: async () => [] }) })
    assert.deepEqual(data.repos, [])
    // 内边距 8*2 + 标题 24 + 提示行 24
    assert.equal(repositories.height(data), 64)
  })

  test("标题总数取用户接口的仓库计数（与身份区同口径），拿不到时退回列表长度", async () => {
    const repos = [repo("a"), repo("b")]
    // 默认 mock 用户 repo_count 42 / public_repo_count 30 → 取 public_repo_count
    const fromUser = await prepare(repositories, { api: makeApi({ repos: async () => repos }) })
    assert.equal(fromUser.total, 30)

    // 没有 public_repo_count 时用 repo_count
    const onlyRepoCount = await prepare(repositories, {
      api: makeApi({ repos: async () => repos, user: async () => ({ username: "x", repo_count: 77 }) }),
    })
    assert.equal(onlyRepoCount.total, 77)

    // 用户接口没给计数 → 退回列表长度
    const noCounts = await prepare(repositories, {
      api: makeApi({ repos: async () => repos, user: async () => ({ username: "x" }) }),
    })
    assert.equal(noCounts.total, 2)

    // 用户接口抛错不拖垮列表 → 退回列表长度
    const failing = await prepare(repositories, {
      api: makeApi({
        repos: async () => repos,
        user: async () => {
          throw new Error("boom")
        },
      }),
    })
    assert.equal(failing.total, 2)
    assert.equal(failing.repos.length, 2)
  })

  test("仓库名做了 HTML 转义", async () => {
    const api = makeApi({ repos: async () => [repo("<script>alert(1)</script>")] })
    const data = await prepare(repositories, { api })
    const { html } = await renderPartial({ template: "classic", plugin: repositories, data })
    assert.ok(html.includes("&lt;script&gt;"))
    assert.ok(!html.includes("<script>"))
  })

  test("仓库行对齐上游：日期落在标题行，语言色点用真实语言色", async () => {
    const api = makeApi({
      repos: async () => [repo("metrics", { stars: 12, language: "Go", color: "#00ADD8", updated: "2026-01-02" })],
    })
    const data = await prepare(repositories, { api })
    const { html } = await renderPartial({ template: "classic", plugin: repositories, data })

    // 标题行右侧的 10px 灰字日期（上游 .repository .name 的第二个 span）
    assert.ok(html.includes("updated 2 Jan 2026"), html)
    // 语言色点用接口给的真实语言色，而不是中性灰
    assert.match(html, /fill="#00ADD8"/)
  })

  test("元数据行带 fork 计数（上游 .infos 的计数里我们数据源有的都画）", async () => {
    const api = makeApi({
      repos: async () => [repo("metrics", { stars: 12, forks: 1920, language: "Go", color: "#00ADD8" })],
    })
    const data = await prepare(repositories, { api })
    const { html } = await renderPartial({ template: "classic", plugin: repositories, data })

    assert.match(html, /<text[^>]*>12<\/text>/)
    assert.match(html, /<text[^>]*>1\.92k<\/text>/)
  })

  test("计数为 0 也照画（与上游一致，不做零值省略）", async () => {
    const api = makeApi({ repos: async () => [repo("metrics", { stars: 12, language: "Go", color: "#00ADD8" })] })
    const data = await prepare(repositories, { api })
    const { html } = await renderPartial({ template: "classic", plugin: repositories, data })

    assert.match(html, /<text[^>]*>0<\/text>/)
  })

  test("描述行按仓库实际描述渲染，行高随之变化", async () => {
    const api = makeApi({ repos: async () => [repo("with", { description: "a card" }), repo("without")] })
    const data = await prepare(repositories, { api })

    assert.equal(data.repos[0].height, 56)
    assert.equal(data.repos[1].height, 40)
    const { html } = await renderPartial({ template: "classic", plugin: repositories, data })
    assert.ok(html.includes("a card"))
  })

  test("enrichRepos 补齐精确计数后才画 issue / PR / fork 标记", async () => {
    const api = makeApi({
      repos: async () => [{ ...repo("metrics"), issue_count_includes_prs: true }],
      enrichRepos: async (repos: Repo[]) => repos.map(item => ({
        ...item,
        open_issue_count: 3,
        open_pull_request_count: 1,
        is_fork: true,
        issue_count_includes_prs: false,
      })),
    })
    const data = await prepare(repositories, { api })

    assert.equal(data.repos[0].issues, "3")
    assert.equal(data.repos[0].pulls, "1")
    assert.equal(data.repos[0].fork, true)
  })

  test("enrichRepos 抛错时回退列表接口字段并告警，插件不变成告警块", async () => {
    const api = makeApi({
      repos: async () => [{ ...repo("metrics"), issue_count_includes_prs: true }],
      enrichRepos: async () => {
        throw new Error("boom")
      },
    })
    const { output, result } = await captureConsole(["warn"], () => prepare(repositories, { api }))

    assert.equal(result.repos.length, 1)
    assert.equal(result.repos[0].issues, undefined)
    assert.ok(output.join("\n").includes("仓库计数补齐失败"), output.join("\n"))
  })
})

describe("activity 插件", () => {
  const activity = registry.activity

  test("顶层计数原样透传", async () => {
    const api = makeApi({
      activities: async () => activities({ commit_count: 58, pull_request_count: 20, code_review_count: 9 }),
    })
    const data = await prepare(activity, { api })
    assert.equal(data.commits, 58)
    assert.equal(data.pullRequests, 20)
    assert.equal(data.codeReviews, 9)
  })

  test("仓库按 create_at 倒序，缺日期的排在最后", async () => {
    const api = makeApi({
      activities: async () => activities({
        repos: [
          activityRepo("old", "2026-01-01T00:00:00Z"),
          activityRepo("new", "2026-03-01T00:00:00Z"),
          { ...activityRepo("nodate", ""), create_at: "" },
        ],
      }),
    })
    const data = await prepare(activity, { api })
    assert.deepEqual(data.repos.map((item: { label: string }) => item.label), ["new", "old", "nodate"])
    assert.equal(data.repos[0].dateLabel, "created")
  })

  test("接口返回 null 时不抛错，退化成提示行", async () => {
    // 接口返回 null 是真实存在的情况（204），不是测试造出来的
    const data = await prepare(activity, {
      api: makeApi({ activities: async () => null as unknown as Activities }),
    })
    assert.deepEqual(data.repos, [])
    assert.equal(activity.height(data), 64)
  })
})

describe("achievements 插件", () => {
  const achievements = registry.achievements
  const api = makeApi({
    user: async () => ({ username: "x", repo_count: 42, stars_count: 512, follower_count: 128 }),
    activities: async () => activities({ commit_count: 58, pull_request_count: 20, code_review_count: 17 }),
    calendar: async () => ({}),
  })

  test("每个目标只出已达成的最高档", async () => {
    const data = await prepare(achievements, { api })
    const labels = data.badges.map((badge: { label: string }) => badge.label)
    // 42 → 10 而非 50；512 → 100 而非 1000；128 → 100
    assert.ok(labels.includes("10 repos"), labels.join(", "))
    assert.ok(labels.includes("100 stars"), labels.join(", "))
    assert.ok(labels.includes("100 followers"), labels.join(", "))
    assert.ok(data.badges.every((badge: { reached: boolean }) => badge.reached))
  })

  test("未达成的目标默认不展示，locked 打开后补上", async () => {
    const data = await prepare(achievements, { api })
    const withLocked = await prepare(achievements, { api, options: { locked: true } })
    assert.ok(withLocked.badges.length > data.badges.length)
    assert.ok(withLocked.badges.some((badge: { reached: boolean }) => !badge.reached))
  })

  test("进度环口径：已达成看下一档，到顶记 1，未达成看第一档", async () => {
    const data = await prepare(achievements, { api })
    const find = (list: Array<{ key: string; progress: number }>, key: string) => list.find(badge => badge.key === key)
    // 512 达成 100 档、下一档 1000 → 0.512；42 达成 10 档、下一档 50 → 0.84
    assert.equal(find(data.badges, "stars")?.progress, 0.512)
    assert.equal(find(data.badges, "repos")?.progress, 0.84)
    // 未达成（活跃天数 0）时进度为 0，环上不画弧
    const withLocked = await prepare(achievements, { api, options: { locked: true } })
    assert.equal(find(withLocked.badges, "days")?.progress, 0)
    // 已到最高档：整圈
    const top = await prepare(achievements, {
      api: makeApi({
        user: async () => ({ username: "x", stars_count: 5000 }),
        activities: async () => activities(),
        calendar: async () => ({}),
      }),
    })
    assert.equal(find(top.badges, "stars")?.progress, 1)
  })

  test("一个都没达成时不产出徽章，高度只含提示行", async () => {
    const empty = makeApi({
      user: async () => ({ username: "x" }),
      activities: async () => activities(),
      calendar: async () => ({}),
    })
    const data = await prepare(achievements, { api: empty })
    assert.deepEqual(data.badges, [])
    assert.equal(data.unlocked, 0)
    assert.equal(achievements.height(data), 64)
  })

  test("高度随徽章行数变化：4 枚一行，5 枚起两行", async () => {
    // 内边距 8*2 + 标题 24 + 一行格高 76（480 宽下按输出像素换算）；两行再加一个格距 8
    assert.equal(achievements.height(await prepare(achievements, { api, options: { limit: 4 } })), 116)
    assert.equal(achievements.height(await prepare(achievements, { api, options: { limit: 5 } })), 200)
  })

  test("档位名跟随已达成的最高档，胶囊显示实际数值", async () => {
    const data = await prepare(achievements, { api })
    const find = (list: Array<{ key: string }>, key: string) => list.find(badge => badge.key === key) as any
    // 42 repos → 第 2 档 → B / Great；512 stars → 第 3 档 → A / Super；58 commits → 第 1 档 → C（无档位名）
    assert.equal(find(data.badges, "repos").rank, "B")
    assert.equal(find(data.badges, "repos").prefix, "Great")
    assert.equal(find(data.badges, "stars").rank, "A")
    assert.equal(find(data.badges, "stars").prefix, "Super")
    assert.equal(find(data.badges, "commits").rank, "C")
    assert.equal(find(data.badges, "commits").prefix, "")
    // 胶囊里的数值是当前实际值，不是档位阈值
    assert.equal(find(data.badges, "stars").value, 512)
    assert.equal(find(data.badges, "repos").value, 42)
    // 未达成记 X，没有档位名
    const withLocked = await prepare(achievements, { api, options: { locked: true } })
    assert.equal(find(withLocked.badges, "days").rank, "X")
    assert.equal(find(withLocked.badges, "days").prefix, "")
  })

  test("classic 片段画出档位名与实际数值", async () => {
    const data = await prepare(achievements, { api })
    const { html } = await renderPartial({ template: "classic", plugin: achievements, data })
    assert.ok(html.includes("Great"), "缺 Great 档位名")
    assert.ok(html.includes("Super"), "缺 Super 档位名")
    assert.ok(html.includes(">512<"), "胶囊里不是实际数值 512")
  })
})

describe("streaks 插件", () => {
  const streaks = registry.streaks

  test("连续两天活跃，当前连续为 2", async () => {
    const api = makeApi({
      calendar: async () => ({ [dateKey(-2)]: { score: 1 }, [dateKey(-1)]: { score: 1 } }),
    })
    const data = await prepare(streaks, { api })
    assert.equal(data.current, 2)
    assert.equal(data.longest, 2)
    assert.equal(data.activeDays, 2)
  })

  test("最后活跃日早于昨天，视作已中断", async () => {
    const api = makeApi({ calendar: async () => ({ [dateKey(-5)]: { score: 1 } }) })
    const data = await prepare(streaks, { api })
    assert.equal(data.current, 0)
    assert.equal(data.longest, 1)
  })

  test("日历为空时不报错", async () => {
    const data = await prepare(streaks, { api: makeApi({ calendar: async () => ({}) }) })
    assert.equal(data.current, 0)
    assert.equal(data.longest, 0)
    // 内边距 8*2 + 标题 24 + 数字区 48
    assert.equal(streaks.height(data), 88)
  })
})

describe("score 插件", () => {
  const score = registry.score

  test("按最近 12 个自然月分桶，缺失月份补 0", async () => {
    const data = await prepare(score, { api: makeApi({ calendar: async () => ({}) }) })
    assert.equal(data.months.length, 12)
    assert.ok(data.months.every((month: { value: number }) => month.value === 0))
  })

  test("柱高按占最高月的比例，最高月为 100%", async () => {
    const api = makeApi({
      calendar: async () => ({ [dateKey(0)]: { score: 5 }, [dateKey(-40)]: { score: 1 } }),
    })
    const data = await prepare(score, { api })
    const peak = Math.max(...data.months.map((month: { percent: number }) => month.percent))
    assert.equal(peak, 100)
    // 内边距 8*2 + 标题 24 + 图表 80
    assert.equal(score.height(data), 120)
  })

  test("数据源没有活跃分口径时改按提交数累计，标题与单位跟着换", async () => {
    const api = makeApi({
      calendar: async () => ({ [dateKey(0)]: { commit_count: 7, score: 1 } }),
      capabilities: { dailyMetrics: ["commits", "all"] },
    })
    const data = await prepare(score, { api })

    assert.equal(data.title, "Contributions")
    assert.equal(data.unit, "contributions")
    assert.equal(data.command, "contributions")
    // 按 commit_count 累计，而不是活跃分
    assert.equal(data.total, "7")
    assert.equal(data.peak, "7")
  })

  test("默认口径仍是活跃分，标题与单位不变", async () => {
    const api = makeApi({ calendar: async () => ({ [dateKey(0)]: { commit_count: 7, score: 2.5 } }) })
    const data = await prepare(score, { api })

    assert.equal(data.title, "Activity score")
    assert.equal(data.unit, "total")
    assert.equal(data.command, "score")
    // 浮点活跃分展示前取整
    assert.equal(data.total, "3")
  })
})

describe("habits 插件", () => {
  const habits = registry.habits

  test("星期分布 7 天，按活跃分累计", async () => {
    const api = makeApi({ calendar: async () => ({ [dateKey(0)]: { score: 3 } }) })
    const data = await prepare(habits, { api })
    assert.equal(data.days.length, 7)
    assert.equal(data.days.reduce((sum: number, day: { value: number }) => sum + day.value, 0), 3)
  })

  test("无数据时峰值用占位符，不出现 undefined", async () => {
    const data = await prepare(habits, { api: makeApi({ calendar: async () => ({}) }) })
    assert.equal(data.best, "—")
    assert.equal(habits.height(data), 120)
  })

  test("数据源没有活跃分口径时按提交数累计", async () => {
    const api = makeApi({
      calendar: async () => ({ [dateKey(0)]: { commit_count: 5, score: 1 } }),
      capabilities: { dailyMetrics: ["commits", "all"] },
    })
    const data = await prepare(habits, { api })

    assert.equal(data.days.reduce((sum: number, day: { value: number }) => sum + day.value, 0), 5)
    assert.equal(data.total, "5")
  })

  test("有数据时补一行事实（活跃星期数 + 周末占比），高度预留一行", async () => {
    // 2026-01-05 是周一、2026-01-10 是周六：活跃量 3 + 1，周末占 1/4
    const api = makeApi({ calendar: async () => ({ "20260105": { score: 3 }, "20260110": { score: 1 } }) })
    const data = await prepare(habits, { api })

    assert.deepEqual(data.facts, ["Active on 2/7 weekdays", "Weekends 25% of activity"])
    assert.equal(data.factsHeight, 18)
    assert.equal(habits.height(data), 120 + 18)
  })

  test("数据源提供 languageCommits 时出语言图，超出 6 格并入 Other", async () => {
    const api = makeApi({
      calendar: async () => ({ "20260105": { score: 3 } }),
      languageCommits: async () => [
        { language: "Kotlin", color: "#A97BFF", commits: 435 },
        { language: "TypeScript", color: "#3178c6", commits: 28 },
        { language: "", color: "", commits: 6 },
        { language: "Go", color: "#00ADD8", commits: 5 },
        { language: "Python", color: "#3572A5", commits: 4 },
        { language: "Shell", color: "#89e051", commits: 3 },
        { language: "Rust", color: "#dea584", commits: 2 },
      ],
    })
    const data = await prepare(habits, { api })

    // 前 5 格保留；没有主语言的 6 与超格的 Shell 3 + Rust 2 都落进同一个 Other
    assert.deepEqual(data.languages.map((lang: { name: string }) => lang.name), [
      "Kotlin", "TypeScript", "Other", "Go", "Python",
    ])
    const other = data.languages.find((lang: { name: string }) => lang.name === "Other")
    assert.equal(other.commits, 6 + 3 + 2)
    assert.equal(other.color, "#8b949e")
    assert.equal(Math.round(data.languages[0].percent), 90)
    assert.equal(data.block.rows, 2)
    assert.equal(data.block.height, 16 + 8 + 8 + 2 * 18)
    assert.equal(data.languageDays, 30)
    assert.equal(data.languageTotal, "483")
    assert.equal(habits.height(data), 120 + 18 + 68)
  })

  test("languageCommits 抛错时降级为不出图，不拖垮整块 habits", async () => {
    const api = makeApi({
      calendar: async () => ({ "20260105": { score: 3 } }),
      languageCommits: async () => {
        throw new Error("GitHub GraphQL 500")
      },
    })
    const data = await prepare(habits, { api })

    assert.deepEqual(data.languages, [])
    assert.equal(data.block, null)
    assert.equal(data.languageTotal, "")
    assert.equal(habits.height(data), 120 + 18)
  })
})

describe("groups 插件", () => {
  const groups = registry.groups

  test("列表端点拿不到时退化为计数", async () => {
    // mock 的 request 返回 null，与端点不存在同构
    const api = makeApi({ user: async () => ({ username: "x", group_count: 7 }) })
    const data = await prepare(groups, { api })
    assert.deepEqual(data.groups, [])
    assert.equal(data.total, 7)
    assert.equal(data.countOnly, true)
    assert.equal(groups.height(data), 64)
  })

  test("端点抛错时不让整块变成告警块", async () => {
    const api = makeApi({
      user: async () => ({ username: "x", group_count: 2 }),
      request: async () => { throw new Error("404") },
    })
    const data = await prepare(groups, { api })
    assert.equal(data.total, 2)
    assert.equal(data.countOnly, true)
  })

  test("拿到列表时按 limit 截断，总数仍按接口返回", async () => {
    const api = makeApi({
      user: async () => ({ username: "x", group_count: 3 }),
      request: async () => [{ name: "g1", slug: "g1" }, { name: "g2", slug: "g2" }],
    })
    const data = await prepare(groups, { api, options: { limit: 1 } })
    assert.deepEqual(data.groups.map((group: { name: string }) => group.name), ["g1"])
    assert.equal(data.total, 2)
    assert.equal(data.countOnly, false)
  })

  test("GitHub 平台改查 orgs 端点，文案换成 organizations", async () => {
    const paths: string[] = []
    const api = makeApi({
      user: async () => ({ username: "someone", group_count: 2 }),
      request: async (pathname: string) => {
        paths.push(pathname)
        // GitHub 的 orgs 只有 login，没有 name / slug
        return [{ login: "octo-org" }, { login: "acme" }]
      },
    })
    const data = await prepare(groups, { api, platform: "github" })

    assert.deepEqual(paths, ["/users/someone/orgs"])
    assert.deepEqual(data.groups.map((group: { name: string }) => group.name), ["octo-org", "acme"])
    assert.equal(data.title, "Organizations")
    assert.equal(data.unit, "organizations")
    assert.equal(data.path, "orgs")
    assert.equal(data.total, 2)
    assert.equal(data.countOnly, false)
  })

  test("用户详情带回团队列表时优先用它，不再打列表端点", async () => {
    const paths: string[] = []
    const api = makeApi({
      user: async () => ({
        username: "someone",
        group_count: 2,
        group_list: [
          { name: "ZenKitX", slug: "ZenKitX" },
          { name: "SDU-SNA", slug: "SDU-SNA", repos: "12" },
        ],
      }),
      request: async (pathname: string) => {
        paths.push(pathname)
        return []
      },
    })
    const data = await prepare(groups, { api, platform: "github" })

    assert.deepEqual(paths, [], "用户详情已给出列表时不应再请求端点")
    assert.deepEqual(data.groups.map((group: { name: string }) => group.name), ["ZenKitX", "SDU-SNA"])
    assert.equal(data.groups[1].repos, "12")
    assert.equal(data.total, 2)
    assert.equal(data.countOnly, false)
    assert.equal(data.title, "Organizations")
  })

  test("CNB 平台查 groups 端点，文案保持 groups", async () => {
    const paths: string[] = []
    const api = makeApi({
      user: async () => ({ username: "someone", group_count: 1 }),
      request: async (pathname: string) => {
        paths.push(pathname)
        return [{ name: "g1", slug: "g1" }]
      },
    })
    const data = await prepare(groups, { api })

    assert.deepEqual(paths, ["/users/someone/groups"])
    assert.equal(data.title, "Groups")
    assert.equal(data.unit, "groups")
    assert.equal(data.path, "groups")
    assert.equal(data.unavailable, "Group list unavailable")
  })
})

describe("steam 插件", () => {
  const steam = registry.steam
  // steam 不走 CNB api，mock 由 config.mock 触发（第三方数据源的约定）
  const prepareSteam = (options: Record<string, unknown> = {}) =>
    steam.prepare({
      api: makeApi(),
      config: { username: "someone", width: 480, timeout: 5000, mock: true },
      utils,
      options: { ...defaultOptions(steam), ...options },
    })

  test("未配置时渲染提示行，不发请求", async () => {
    const data = await prepare(steam)
    assert.ok(data.hint.includes("steam_user"))
    assert.equal(data.player, null)
    assert.equal(data.showPlayer, false)
    assert.deepEqual(data.mostPlayed, [])
    // 内边距 8*2 + 标题 24 + 间距 10 + 提示行 20
    assert.equal(steam.height(data), 70)
  })

  test("mock 模式拉取玩家与游戏，默认参数对齐上游（1 + 1 + 阈值 2）", async () => {
    const data = await prepareSteam()
    assert.equal(data.count, 6)
    assert.equal(data.player?.name, "cnb-gamer")
    assert.equal(data.player?.level, "42")
    // 上游默认 games_limit / recent_games_limit 都是 1
    assert.deepEqual(data.mostPlayed.map((game: { name: string }) => game.name), ["Counter-Strike 2"])
    assert.deepEqual(data.recentlyPlayed.map((game: { name: string }) => game.name), ["Counter-Strike 2"])
    // 上游版式：名称 + 类型 + 时长 + 最近游玩 + 成就进度
    assert.equal(data.mostPlayed[0].hours, "420 hours played")
    assert.ok(data.mostPlayed[0].genres.includes("Action"))
    assert.match(data.mostPlayed[0].played, /^Last played on \d{1,2} \w+ \d{4}$/)
    assert.equal(data.mostPlayed[0].achievementsText, "0 / 1 achievements unlocked")
    assert.deepEqual(data.mostPlayed[0].achievements, [])
    // player 44 + 两个「小节标题 20 + 1 块 × (72 + 间距 10)」
    assert.equal(steam.height(data), 318)
  })

  test("已解锁成就展开明细列表，超过 limit 时补 +N others", async () => {
    const data = await prepareSteam({ games_limit: 2, achievements_limit: 2 })
    const dota = data.mostPlayed[1] // CS2 之后是 Dota 2（achieved 43）
    assert.equal(dota.name, "Dota 2")
    assert.equal(dota.rateAchieved, 43)
    assert.equal(dota.achievements.length, 2) // 受 achievements_limit 截断
    assert.equal(dota.more, 41)
    assert.equal(dota.achievements[0].name, "Reach level 100")
    const { html } = await renderPartial({ template: "classic", plugin: steam, data })
    assert.match(html, /\+41 others\.\.\./)
    assert.match(html, /Reach level 100/)
  })

  test("games_ignored 过滤指定 App ID", async () => {
    const data = await prepareSteam({ games_ignored: ["730"], games_limit: 5 })
    assert.ok(!data.mostPlayed.some((game: { name: string }) => game.name === "Counter-Strike 2"))
  })

  test("games_limit 为 0 时不展开常玩列表，仍保留区块", async () => {
    const data = await prepareSteam({ games_limit: 0 })
    assert.deepEqual(data.mostPlayed, [])
    assert.equal(data.showMostPlayed, true)
    const { html } = await renderPartial({ template: "classic", plugin: steam, data })
    assert.match(html, /No games/)
  })

  test("playtime_threshold 过滤低于门槛的游戏", async () => {
    const data = await prepareSteam({ playtime_threshold: 100, games_limit: 5 })
    assert.ok(data.mostPlayed.every((game: { hours: string }) => Number.parseInt(game.hours, 10) >= 100))
    assert.equal(data.mostPlayed.length, 3) // 420 / 310 / 180
  })

  test("中文 locale 时文案与日期本地化", async () => {
    const data = await prepareSteam({ locale: "zh-CN" })
    assert.equal(data.player?.levelLabel, "Steam 等级 42")
    assert.equal(data.countLabel, "6 个游戏")
    assert.equal(data.playtimeLabel, "累计游玩 1.14k 小时")
    assert.equal(data.labels.mostPlayed, "最常玩")
    assert.equal(data.mostPlayed[0].hours, "游玩 420 小时")
    assert.equal(data.mostPlayed[0].achievementsText, "已解锁 0 / 1 项成就")
    assert.match(data.mostPlayed[0].played, /^最近游玩：\d{4}年\d{1,2}月\d{1,2}日$/)
    assert.match(data.mostPlayed[0].achievements[0]?.unlocked ?? "", /^$|\d{4}年\d{1,2}月\d{1,2}日$/)
  })

  test("非法 locale 回落英文，不影响其他字段", async () => {
    const data = await prepareSteam({ locale: "fr" })
    assert.equal(data.player?.levelLabel, "Steam level 42")
    assert.equal(data.labels.mostPlayed, "Most played")
  })

  test("游戏名做了 HTML 转义", async () => {
    // 直接构造数据，不依赖 Steam 接口（partial 只认数据形状）
    const data = {
      sections: ["most-played"],
      player: null,
      count: 1,
      playtime: "1",
      countLabel: "1 games",
      playtimeLabel: "1 hours played",
      labels: { mostPlayed: "Most played", recentlyPlayed: "Recently played", noGames: "No games", noRecent: "No recent games" },
      mostPlayed: [{
        id: "1", name: "<script>alert(1)</script>", icon: "",
        genres: "Action", hours: "1 hours played", played: "",
        rateTotal: 0, rateAchieved: 0, achievementsText: "", achievements: [], more: 0, moreText: "",
        blockHeight: 44,
      }],
      recentlyPlayed: [],
      showPlayer: false,
      showMostPlayed: true,
      showRecentlyPlayed: false,
      hint: "",
      height: 92,
    }
    const { html } = await renderPartial({ template: "classic", plugin: steam, data })
    assert.ok(html.includes("&lt;script&gt;"))
    assert.ok(!html.includes("<script>"))
  })
})

describe("contributions 插件", () => {
  const contributions = registry.contributions

  test("CNB 按天累加所选统计项，占比按原始值算", async () => {
    const api = makeApi({
      calendar: async () => ({
        [dateKey(0)]: { commit_count: 3, valid_pr_count: 1, valid_cr_count: 2, issues_count: 4, score: 0.5 },
      }),
    })
    const data = await prepare(contributions, { api })

    assert.deepEqual(
      data.items.map((item: { key: string; value: number }) => [item.key, item.value]),
      [["commits", 3], ["pull_requests", 1], ["code_reviews", 2], ["issues", 4]],
    )
    // 分母是所选项之和（3+1+2+4=10）：未勾选的 score 不参与占比
    assert.equal(data.items[0].percent, 30)
    assert.equal(data.activeDays, 1)
    assert.equal(data.year, new Date().getUTCFullYear())
  })

  test("数据源提供区间总计时改用总计，缺的口径告警后忽略", async () => {
    const api = makeApi({
      calendar: async () => ({ [dateKey(0)]: { commit_count: 9 } }),
      capabilities: { contributionTotals: true },
      contributions: async () => ({ commits: 10, pull_requests: 4, code_reviews: 2, issues: 1 }),
    })
    const { output, result } = await captureConsole(["warn"], () =>
      prepare(contributions, { api, options: { items: ["commits", "pull_requests", "score"] } }))

    assert.deepEqual(result.items.map((item: { key: string }) => item.key), ["commits", "pull_requests"])
    // 数值来自区间总计（contributionsCollection），不是按天累加的 9
    assert.equal(result.items[0].value, 10)
    assert.ok(output.some(line => line.includes("没有 score 口径")), output.join("\n"))
  })

  test("活跃天数与所选统计项无关：只有活跃分的那天也算活跃", async () => {
    const api = makeApi({ calendar: async () => ({ [dateKey(0)]: { score: 5 } }) })
    const data = await prepare(contributions, { api, options: { items: ["commits"] } })

    assert.equal(data.items[0].value, 0)
    assert.equal(data.activeDays, 1)
  })

  test("活跃天数只有 1 天时标题用单数 active day", async () => {
    const api = makeApi({ calendar: async () => ({ [dateKey(0)]: { commit_count: 1 } }) })
    const data = await prepare(contributions, { api })
    const { html } = await renderPartial({ template: "classic", plugin: contributions, data })

    assert.equal(data.activeDays, 1)
    assert.ok(html.includes("active day"), html)
    assert.ok(!html.includes("active days"), html)
  })
})
