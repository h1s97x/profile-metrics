/**
 * GitHub 适配器单测。
 *
 * 全部走 stubFetch，不发真实网络请求 —— 断言的是「我们怎么问 GitHub」与
 * 「GitHub 的返回怎么归一成 CNB 口径」，两者都不该依赖线上数据。
 */

import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { LANGUAGE_COLOR_COUNT, languageColor } from "../src/github-colors.ts"
import { createGithubApi } from "../src/github.ts"
import { stubFetch } from "./helpers.ts"

const DAY = 24 * 60 * 60 * 1000
const GRAPHQL = "https://api.github.com/graphql"

interface Call {
  url: string
  init: any
  /** GraphQL 请求体（REST 请求为 undefined） */
  body: any
}

const isGraphql = (call: Call): boolean => call.url.startsWith(GRAPHQL)

/** GraphQL 操作名：查询串以 `query <name>(` 开头 */
const operation = (call: Call): string => /query\s+(\w+)/.exec(String(call.body?.query ?? ""))?.[1] ?? ""

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } })

/**
 * 用 handler 接管 fetch：记录每次调用，handler 返回 Response 则原样用，
 * 返回普通对象则当作 JSON 响应体。
 */
function router(handler: (call: Call) => unknown): { calls: Call[]; restore: () => void } {
  const calls: Call[] = []
  const restore = stubFetch((async (input: any, init: any) => {
    const raw = typeof init?.body === "string" ? init.body : ""
    const call: Call = { url: String(input), init, body: raw ? JSON.parse(raw) : undefined }
    calls.push(call)
    const result = await handler(call)
    return result instanceof Response ? result : json(result)
  }) as typeof fetch)
  return { calls, restore }
}

const queryOf = (call: Call): URLSearchParams => new URL(call.url).searchParams

const headersOf = (call: Call): Record<string, string> => (call.init?.headers ?? {}) as Record<string, string>

const userNode = (overrides: Record<string, unknown> = {}) => ({
  login: "octo",
  name: "The Octocat",
  avatarUrl: "https://avatars.example/octo.png",
  bio: "hi",
  company: "@github",
  location: "SF",
  websiteUrl: "https://octo.example",
  createdAt: "2011-01-25T18:44:36Z",
  followers: { totalCount: 12 },
  following: { totalCount: 7 },
  repositories: { totalCount: 34 },
  starredRepositories: { totalCount: 56 },
  organizations: { totalCount: 3 },
  ...overrides,
})

describe("github-colors 色表", () => {
  test("收录量与查询口径", () => {
    assert.ok(LANGUAGE_COLOR_COUNT > 400, `色表只有 ${LANGUAGE_COLOR_COUNT} 条`)
    assert.equal(languageColor("TypeScript"), "#3178c6")
    assert.equal(languageColor("Rust"), "#dea584")
    // 表里没有的语言留空，由插件用灰兜底 —— 不编造颜色
    assert.equal(languageColor("Totally Unknown Language"), "")
    assert.equal(languageColor(""), "")
    assert.equal(languageColor(null), "")
  })
})

describe("createGithubApi · 用户", () => {
  test("GraphQL 取资料与计数，归一成 CNB 的 ApiUser 口径", async t => {
    const { calls, restore } = router(call => {
      assert.ok(isGraphql(call), `意外的请求: ${call.url}`)
      return { data: { user: userNode() } }
    })
    t.after(restore)

    const api = createGithubApi({ token: "t0ken" })
    const user = await api.user("octo")

    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, GRAPHQL)
    assert.equal(calls[0].init?.method, "POST")
    assert.equal(headersOf(calls[0]).Authorization, "Bearer t0ken")
    assert.equal(calls[0].body.variables.login, "octo")

    assert.deepEqual(user, {
      username: "octo",
      nickname: "The Octocat",
      avatar: "https://avatars.example/octo.png",
      bio: "hi",
      company: "@github",
      location: "SF",
      site: "https://octo.example",
      created_at: "2011-01-25T18:44:36Z",
      follower_count: 12,
      follow_count: 7,
      public_repo_count: 34,
      repo_count: 34,
      stars_count: 56,
      // GitHub 的 organization 对应 CNB 的 group
      group_count: 3,
    })
    // 没有 verified 口径：字段缺席，base 插件按 false 渲染
    assert.equal("verified" in user, false)
  })

  test("昵称缺失时回落 login，计数缺失时给 0", async t => {
    const { restore } = router(() => ({ data: { user: { login: "octo", name: null } } }))
    t.after(restore)

    const user = await createGithubApi().user("octo")
    assert.equal(user.nickname, "octo")
    assert.equal(user.avatar, "")
    assert.equal(user.follower_count, 0)
    assert.equal(user.group_count, 0)
    assert.equal(user.created_at, undefined)
  })

  test("身份区三项元信息：接口给了才写字段，null 不写成空串", async t => {
    const { restore } = router(() => ({
      data: {
        user: userNode({
          isHireable: true,
          twitterUsername: "octocat",
          repositoriesContributedTo: { totalCount: 69 },
        }),
      },
    }))
    t.after(restore)

    const user = await createGithubApi().user("octo")
    assert.equal(user.hireable, true)
    assert.equal(user.twitter, "octocat")
    assert.equal(user.contributed_repo_count, 69)
  })

  test("twitterUsername 为 null、贡献仓库数为 0 时不写字段（不让插件渲染空项）", async t => {
    const { restore } = router(() => ({
      data: {
        user: userNode({ isHireable: false, twitterUsername: null, repositoriesContributedTo: { totalCount: 0 } }),
      },
    }))
    t.after(restore)

    const user = await createGithubApi().user("octo")
    assert.equal(user.hireable, false)
    assert.equal("twitter" in user, false)
    assert.equal("contributed_repo_count" in user, false)
  })

  test("团队列表随用户查询一次带回，nodes 为空时不写字段", async t => {
    const { calls, restore } = router(() => ({
      data: {
        user: userNode({
          organizations: {
            totalCount: 2,
            nodes: [{ login: "octo-org", name: "Octo Org" }, { login: "acme", name: null }],
          },
        }),
      },
    }))
    t.after(restore)

    const user = await createGithubApi({ token: "t0ken" }).user("octo")

    // 列表随用户查询一起回来，不额外发请求；带自己令牌时能看到私有成员身份
    assert.equal(calls.length, 1)
    assert.match(String(calls[0].body.query), /organizations\(first: 20\)/)
    assert.deepEqual(user.group_list, [
      { name: "Octo Org", slug: "octo-org" },
      { name: "acme", slug: "acme" },
    ])
    assert.equal(user.group_count, 2)
  })

  test("organizations.nodes 为空时不写 group_list，插件退回列表端点", async t => {
    const { restore } = router(() => ({
      data: { user: userNode({ organizations: { totalCount: 3, nodes: [] } }) },
    }))
    t.after(restore)

    const user = await createGithubApi().user("octo")
    assert.equal("group_list" in user, false)
    assert.equal(user.group_count, 3)
  })

  test("用户不存在时报出用户名", async t => {
    const { restore } = router(() => ({ data: { user: null } }))
    t.after(restore)

    await assert.rejects(() => createGithubApi().user("ghost"), /GitHub 用户不存在: ghost/)
  })
})

describe("createGithubApi · 报错", () => {
  test("GraphQL errors 数组优先于 data", async t => {
    const { restore } = router(() => ({ data: { user: userNode() }, errors: [{ message: "Bad credentials" }] }))
    t.after(restore)

    await assert.rejects(() => createGithubApi().user("octo"), /GitHub GraphQL user — Bad credentials/)
  })

  test("既无 errors 也无 data 时报「响应缺少 data」", async t => {
    const { restore } = router(() => ({}))
    t.after(restore)

    await assert.rejects(() => createGithubApi().user("octo"), /响应缺少 data/)
  })

  test("HTTP 非 2xx 时带上状态码与操作名", async t => {
    const { restore } = router(() => new Response("nope", { status: 401, statusText: "Unauthorized" }))
    t.after(restore)

    await assert.rejects(() => createGithubApi().user("octo"), /GitHub GraphQL 401 Unauthorized — user/)
  })

  test("REST 非 2xx 时带上数据源名与路径", async t => {
    const { restore } = router(() => new Response("Not Found", { status: 404, statusText: "Not Found" }))
    t.after(restore)

    await assert.rejects(
      () => createGithubApi().repos("octo"),
      /GitHub API 404 Not Found — \/users\/octo\/repos/,
    )
  })
})

describe("createGithubApi · 日历", () => {
  const calendarPayload = {
    data: {
      user: {
        contributionsCollection: {
          contributionCalendar: {
            weeks: [
              { contributionDays: [{ contributionCount: 3, date: "2026-03-05" }, { contributionCount: 0, date: "2026-03-06" }] },
              { contributionDays: [{ contributionCount: 1, date: "2026-03-07" }] },
            ],
          },
        },
      },
    },
  }

  test("不传年份时取尾部 371 天，超过一年的区间被切片", async t => {
    const { calls, restore } = router(call => {
      assert.equal(operation(call), "calendar")
      return calendarPayload
    })
    t.after(restore)

    const now = Date.now()
    const calendar = await createGithubApi().calendar("octo")

    // 371 天 > 366 天上限 → 两段请求
    assert.equal(calls.length, 2)
    const spans = calls.map(call =>
      Date.parse(call.body.variables.to) - Date.parse(call.body.variables.from))
    assert.ok(spans[0] <= 366 * DAY && spans[0] >= 366 * DAY - 2000, `首段跨度 ${spans[0]}`)
    assert.ok(spans[1] > 4 * DAY && spans[1] < 6 * DAY, `尾段跨度 ${spans[1]}`)
    // 起点约在 371 天前（iso 去掉毫秒，容忍 2 秒）
    assert.ok(Math.abs(Date.parse(calls[0].body.variables.from) - (now - 371 * DAY)) < 2000)

    // key 为 YYYYMMDD；0 贡献日不写入（与 CNB 一致，由插件补零）
    assert.deepEqual(calendar, { "20260305": { commit_count: 3 }, "20260307": { commit_count: 1 } })
  })

  test("指定过去年份时取整年，单段请求", async t => {
    const { calls, restore } = router(() => calendarPayload)
    t.after(restore)

    await createGithubApi().calendar("octo", 2025)

    assert.equal(calls.length, 1)
    assert.equal(calls[0].body.variables.from, "2025-01-01T00:00:00Z")
    assert.equal(calls[0].body.variables.to, "2025-12-31T23:59:59Z")
  })

  test("指定当前年份时终点不超过现在", async t => {
    const { calls, restore } = router(() => calendarPayload)
    t.after(restore)

    const year = new Date().getUTCFullYear()
    await createGithubApi().calendar("octo", year)

    assert.equal(calls.length, 1)
    assert.equal(calls[0].body.variables.from, `${year}-01-01T00:00:00Z`)
    assert.ok(Date.parse(calls[0].body.variables.to) <= Date.now() + 1000)
  })
})

describe("createGithubApi · 区间总计", () => {
  test("contributionsCollection 的四类总计归一到插件口径", async t => {
    const { calls, restore } = router(call => {
      assert.equal(operation(call), "totals")
      return {
        data: {
          user: {
            contributionsCollection: {
              totalCommitContributions: 100,
              totalIssueContributions: 20,
              totalPullRequestContributions: 30,
              totalPullRequestReviewContributions: 40,
            },
          },
        },
      }
    })
    t.after(restore)

    const api = createGithubApi()
    assert.ok(api.contributions)
    const totals = await api.contributions("octo", 2025)

    assert.deepEqual(totals, { commits: 100, pull_requests: 30, code_reviews: 40, issues: 20 })
    // 一整年不超过 366 天上限 → 单段
    assert.equal(calls.length, 1)
  })
})

describe("createGithubApi · 语言提交分布", () => {
  test("按主语言累加提交数，无主语言的仓库语言名留空、零提交丢弃", async t => {
    const { calls, restore } = router(call => {
      assert.equal(operation(call), "languages")
      return {
        data: {
          user: {
            contributionsCollection: {
              commitContributionsByRepository: [
                { repository: { primaryLanguage: { name: "Kotlin", color: "#A97BFF" } }, contributions: { totalCount: 250 } },
                { repository: { primaryLanguage: { name: "Kotlin", color: "#A97BFF" } }, contributions: { totalCount: 185 } },
                { repository: { primaryLanguage: { name: "TypeScript", color: "#3178c6" } }, contributions: { totalCount: 28 } },
                { repository: { primaryLanguage: null }, contributions: { totalCount: 6 } },
                { repository: { primaryLanguage: { name: "Go", color: "#00ADD8" } }, contributions: { totalCount: 0 } },
              ],
            },
          },
        },
      }
    })
    t.after(restore)

    const api = createGithubApi()
    assert.ok(api.languageCommits)
    const rows = await api.languageCommits("octo", 30)

    assert.deepEqual(rows, [
      { language: "Kotlin", color: "#A97BFF", commits: 435 },
      { language: "TypeScript", color: "#3178c6", commits: 28 },
      { language: "", color: "", commits: 6 },
    ])
    assert.equal(calls.length, 1)
    // 区间按传入天数回推：变量里必须带 from / to，而不是让服务端取默认区间
    assert.ok(String(calls[0].body.variables.from).endsWith("Z"))
    assert.ok(String(calls[0].body.variables.to).endsWith("Z"))
  })
})

describe("createGithubApi · 置顶仓库", () => {
  test("GraphQL 官方语言色优先，缺失时查本地色表；许可证优先取 SPDX", async t => {
    const { calls, restore } = router(call => {
      assert.equal(operation(call), "pinned")
      return {
        data: {
          user: {
            pinnedItems: {
              nodes: [
                {
                  name: "repo-a",
                  nameWithOwner: "octo/repo-a",
                  description: "d",
                  url: "https://github.com/octo/repo-a",
                  createdAt: "2020-01-01T00:00:00Z",
                  updatedAt: "2024-01-01T00:00:00Z",
                  pushedAt: "2024-02-01T00:00:00Z",
                  stargazerCount: 9,
                  forkCount: 2,
                  issues: { totalCount: 5 },
                  pullRequests: { totalCount: 3 },
                  isFork: false,
                  isPrivate: false,
                  primaryLanguage: { name: "TypeScript", color: "#3178c6" },
                  licenseInfo: { name: "MIT License", spdxId: "MIT" },
                },
                {
                  name: "repo-b",
                  nameWithOwner: "octo/repo-b",
                  description: null,
                  url: "https://github.com/octo/repo-b",
                  createdAt: "2021-01-01T00:00:00Z",
                  updatedAt: "2024-01-01T00:00:00Z",
                  pushedAt: null,
                  stargazerCount: 0,
                  forkCount: 0,
                  issues: { totalCount: 0 },
                  pullRequests: { totalCount: 1 },
                  isFork: true,
                  isPrivate: true,
                  primaryLanguage: { name: "Rust", color: null },
                  licenseInfo: { name: "Other", spdxId: "NOASSERTION" },
                },
                null,
              ],
            },
          },
        },
      }
    })
    t.after(restore)

    const repos = await createGithubApi().pinnedRepos("octo")

    // GitHub 最多 6 个置顶
    assert.equal(calls[0].body.variables.limit, 6)
    assert.equal(repos.length, 2)

    // 回归：Repository 上没有 openIssues 字段（用它会让整个 pinned 查询报错、repos 卡出告警块），
    // 必须走 issues(states: OPEN)
    const sentQuery = String(calls[0].body.query)
    assert.match(sentQuery, /issues\(states:\s*OPEN\)\s*\{\s*totalCount\s*\}/)
    assert.doesNotMatch(sentQuery, /openIssues\s*\{/)
    // 同理没有 openPullRequests；PR 计数与 isFork 一并取回，置顶行不需要再补齐
    assert.match(sentQuery, /pullRequests\(states:\s*OPEN\)\s*\{\s*totalCount\s*\}/)
    assert.match(sentQuery, /isFork/)

    assert.equal(repos[0].name, "repo-a")
    assert.equal(repos[0].path, "octo/repo-a")
    assert.equal(repos[0].star_count, 9)
    assert.equal(repos[0].fork_count, 2)
    assert.equal(repos[0].open_issue_count, 5)
    assert.equal(repos[0].open_pull_request_count, 3)
    assert.equal(repos[0].is_fork, false)
    // GraphQL 给的是精确 issue 数，不带「含 PR」标记
    assert.equal(repos[0].issue_count_includes_prs, false)
    assert.equal(repos[1].is_fork, true)
    assert.equal(repos[0].license, "MIT")
    assert.equal(repos[0].web_url, "https://github.com/octo/repo-a")
    assert.equal(repos[0].visibility_level, "public")
    assert.equal(repos[0].pinned, true)
    // last_updated_at 取 pushed_at（最近一次推送），而非 updated_at
    assert.equal(repos[0].last_updated_at, "2024-02-01T00:00:00Z")
    assert.deepEqual(repos[0].languages, { language: "TypeScript", color: "#3178c6" })

    // 颜色缺失 → 本地 linguist 色表
    assert.deepEqual(repos[1].languages, { language: "Rust", color: "#dea584" })
    // NOASSERTION 不是有效 SPDX，回落许可证名
    assert.equal(repos[1].license, "Other")
    assert.equal(repos[1].visibility_level, "private")
    assert.equal(repos[1].description, "")
    // pushed_at 缺失时回落 updated_at
    assert.equal(repos[1].last_updated_at, "2024-01-01T00:00:00Z")
  })
})

describe("createGithubApi · 仓库列表", () => {
  const repo = (overrides: Record<string, unknown> = {}) => ({
    id: 7,
    name: "r",
    full_name: "octo/r",
    description: "desc",
    html_url: "https://github.com/octo/r",
    stargazers_count: 4,
    forks_count: 1,
    open_issues_count: 2,
    created_at: "2020-01-01T00:00:00Z",
    updated_at: "2024-01-01T00:00:00Z",
    pushed_at: "2024-02-01T00:00:00Z",
    visibility: "public",
    language: "TypeScript",
    license: { spdx_id: "Apache-2.0", name: "Apache License 2.0" },
    ...overrides,
  })

  test("REST 分页拉取，排序参数与 CNB 口径映射", async t => {
    const { calls, restore } = router(call => {
      const page = queryOf(call).get("page")
      return page === "1" ? [repo(), repo({ id: 8, name: "r2", full_name: "octo/r2" })] : [repo({ id: 9, name: "r3", full_name: "octo/r3" })]
    })
    t.after(restore)

    const repos = await createGithubApi().repos("octo", { limit: 3, pageSize: 2 })

    assert.deepEqual(repos.map(item => item.path), ["octo/r", "octo/r2", "octo/r3"])
    assert.equal(calls.length, 2)
    assert.equal(queryOf(calls[0]).get("type"), "owner")
    // GitHub REST 只有 created / updated / pushed，没有按 star 排序
    assert.equal(queryOf(calls[0]).get("sort"), "updated")
    assert.equal(queryOf(calls[0]).get("direction"), "desc")
    assert.equal(queryOf(calls[0]).get("per_page"), "2")
    assert.equal(queryOf(calls[1]).get("page"), "2")
    // 第二页只补足 limit 需要的条数
    assert.equal(queryOf(calls[1]).get("per_page"), "1")

    assert.equal(repos[0].id, "7")
    assert.equal(repos[0].star_count, 4)
    assert.equal(repos[0].fork_count, 1)
    assert.equal(repos[0].open_issue_count, 2)
    assert.equal(repos[0].license, "Apache-2.0")
    assert.equal(repos[0].visibility_level, "public")
    assert.equal(repos[0].last_updated_at, "2024-02-01T00:00:00Z")
    // REST 只给语言名 → 查本地色表
    assert.deepEqual(repos[0].languages, { language: "TypeScript", color: "#3178c6" })
    // 没有次语言口径
    assert.equal(repos[0].second_languages, undefined)
  })

  test("跳过被禁用的仓库：列表条数与 GraphQL 仓库计数同口径", async t => {
    const { restore } = router(() => [
      repo(),
      repo({ id: 10, name: "gone", full_name: "octo/gone", disabled: true }),
    ])
    t.after(restore)

    const repos = await createGithubApi().repos("octo")

    assert.deepEqual(repos.map(item => item.path), ["octo/r"])
  })

  test("orderBy=created_at 映射为 sort=created；未知语言颜色留空", async t => {
    const { calls, restore } = router(() => [
      repo({ language: "Totally Unknown Language", license: null, visibility: undefined, private: true }),
    ])
    t.after(restore)

    const repos = await createGithubApi().repos("octo", { orderBy: "created_at" })

    assert.equal(queryOf(calls[0]).get("sort"), "created")
    assert.deepEqual(repos[0].languages, { language: "Totally Unknown Language", color: "" })
    assert.equal(repos[0].license, "")
    assert.equal(repos[0].visibility_level, "private")
  })

  test("空列表时不去翻第二页", async t => {
    const { calls, restore } = router(() => [])
    t.after(restore)

    assert.deepEqual(await createGithubApi().repos("octo"), [])
    assert.equal(calls.length, 1)
  })
})

describe("createGithubApi · Star 与关注", () => {
  test("starred 走 star+json 拿 starred_at", async t => {
    const { calls, restore } = router(call => {
      assert.match(call.url, /\/users\/octo\/starred/)
      return [{
        starred_at: "2026-01-02T03:04:05Z",
        repo: { name: "r", full_name: "someone/r", stargazers_count: 4, language: "Go" },
      }]
    })
    t.after(restore)

    const repos = await createGithubApi().starredRepos("octo")

    assert.equal(headersOf(calls[0]).Accept, "application/vnd.github.star+json")
    assert.equal(repos.length, 1)
    assert.equal(repos[0].path, "someone/r")
    assert.equal(repos[0].stared, true)
    assert.equal(repos[0].star_time, "2026-01-02T03:04:05Z")
    assert.deepEqual(repos[0].languages, { language: "Go", color: "#00ADD8" })
  })

  test("返回不带 repo 包装时按仓库本身处理，star_time 留空", async t => {
    const { restore } = router(() => [{ name: "r", full_name: "someone/r" }])
    t.after(restore)

    const repos = await createGithubApi().starredRepos("octo")
    assert.equal(repos[0].path, "someone/r")
    assert.equal(repos[0].stared, true)
    assert.equal(repos[0].star_time, "")
  })

  test("粉丝与关注映射成 Person；不传用户名时查当前令牌用户", async t => {
    const { calls, restore } = router(call => {
      assert.match(call.url, /follow(ers|ing)/)
      return [{ login: "a" }, { login: "b" }]
    })
    t.after(restore)

    const api = createGithubApi()
    const followers = await api.followers("octo", 2, 50)
    assert.deepEqual(followers, [
      { nickname: "a", username: "a", is_following: false, freeze: false },
      { nickname: "b", username: "b", is_following: false, freeze: false },
    ])
    assert.equal(queryOf(calls[0]).get("page"), "2")
    assert.equal(queryOf(calls[0]).get("per_page"), "50")

    await api.following()
    assert.match(calls[1].url, /\/user\/following/)
  })
})

describe("createGithubApi · 活跃详情", () => {
  test("按 date 区间过滤新建仓库，计数取区间总计，私有活跃分恒为 0", async t => {
    const { restore } = router(call => {
      if (isGraphql(call)) {
        return operation(call) === "totals"
          ? {
            data: {
              user: {
                contributionsCollection: {
                  totalCommitContributions: 5,
                  totalIssueContributions: 3,
                  totalPullRequestContributions: 2,
                  totalPullRequestReviewContributions: 1,
                },
              },
            },
          }
          : { data: { user: userNode({ organizations: { totalCount: 4 } }) } }
      }
      // 2025-01 区间内 / 外各一个仓库
      return [
        { name: "in", full_name: "octo/in", created_at: "2025-01-10T00:00:00Z", updated_at: "2025-01-11T00:00:00Z", pushed_at: "2025-01-11T00:00:00Z", html_url: "https://github.com/octo/in", visibility: "public" },
        { name: "out", full_name: "octo/out", created_at: "2024-05-01T00:00:00Z", updated_at: "2024-05-02T00:00:00Z", pushed_at: "2024-05-02T00:00:00Z", visibility: "public" },
      ]
    })
    t.after(restore)

    const activities = await createGithubApi().activities("octo", "202501")

    assert.equal(activities.repo_count, 1)
    assert.equal(activities.commit_count, 5)
    assert.equal(activities.pull_request_count, 2)
    assert.equal(activities.code_review_count, 1)
    assert.equal(activities.issues_count, 3)
    assert.equal(activities.group_count, 4)
    // GitHub 没有私有活跃分口径：不编造
    assert.equal(activities.private_score, 0)

    const entry = activities.repos[0]
    assert.equal(entry.create_at, "2025-01-10T00:00:00Z")
    assert.equal(entry.exposed_repo_path, "octo/in")
    assert.equal(entry.repo_unaccessible, false)
    assert.equal(entry.freeze, false)
    assert.equal(entry.visibility_level, "public")
    // 与 CNB 一致：活动详情里的仓库对象不含 web_url 与 access
    assert.equal("web_url" in entry.detail, false)
    assert.equal("access" in entry.detail, false)

    assert.deepEqual(activities.commits, [])
    assert.deepEqual(activities.pull_requests, [])
    assert.deepEqual(activities.issues, [])
    assert.deepEqual(activities.code_reviews, [])
    assert.deepEqual(activities.groups, [])
  })

  test("date 给到具体某天时只算那一天", async t => {
    const { restore } = router(call => {
      if (isGraphql(call)) return { data: { user: userNode() } }
      return [
        { name: "day", full_name: "octo/day", created_at: "2025-01-10T12:00:00Z", updated_at: "2025-01-10T12:00:00Z" },
        { name: "next", full_name: "octo/next", created_at: "2025-01-11T00:00:00Z", updated_at: "2025-01-11T00:00:00Z" },
      ]
    })
    t.after(restore)

    const activities = await createGithubApi().activities("octo", "20250110")
    assert.deepEqual(activities.repos.map(entry => entry.exposed_repo_path), ["octo/day"])
  })
})

describe("createGithubApi · 能力、缓存与请求头", () => {
  test("声明每日口径与区间总计能力", () => {
    const api = createGithubApi()
    assert.deepEqual(api.capabilities, { dailyMetrics: ["commits", "all"], contributionTotals: true })
    assert.equal(typeof api.contributions, "function")
  })

  test("REST 与 GraphQL 共用一份缓存：重复调用只发一次请求", async t => {
    const { calls, restore } = router(call => (isGraphql(call)
      ? { data: { user: userNode() } }
      : [{ name: "r", full_name: "octo/r" }]))
    t.after(restore)

    const api = createGithubApi({ token: "t" })
    await api.user("octo")
    await api.user("octo")
    await api.repos("octo")
    await api.repos("octo")

    assert.equal(calls.length, 2)
    const usage = api.usage?.() ?? []
    assert.deepEqual(
      usage.map(entry => [entry.pathname, entry.calls, entry.fetches]),
      [["/graphql user", 2, 1], ["/users/octo/repos", 2, 1]],
    )
  })

  test("失败的请求不进缓存：重试会重新发请求", async t => {
    let attempts = 0
    const { restore } = router(() => {
      attempts += 1
      if (attempts === 1) throw new Error("boom")
      return { data: { user: userNode() } }
    })
    t.after(restore)

    const api = createGithubApi()
    await assert.rejects(() => api.user("octo"), /boom/)
    const user = await api.user("octo")

    assert.equal(attempts, 2)
    assert.equal(user.username, "octo")
  })

  test("无令牌时不带 Authorization；REST 固定带 UA 与 API 版本", async t => {
    const { calls, restore } = router(call => (isGraphql(call)
      ? { data: { user: userNode() } }
      : [{ name: "r", full_name: "octo/r" }]))
    t.after(restore)

    const api = createGithubApi()
    await api.user("octo")
    await api.repos("octo")

    assert.equal("Authorization" in headersOf(calls[0]), false)
    assert.equal("Authorization" in headersOf(calls[1]), false)
    assert.equal(headersOf(calls[1])["User-Agent"], "profile-metrics")
    assert.equal(headersOf(calls[1])["X-GitHub-Api-Version"], "2022-11-28")
  })

  test("request 直连 REST（groups 插件用它查 orgs）", async t => {
    const { calls, restore } = router(() => [{ login: "octo-org" }])
    t.after(restore)

    const list = await createGithubApi().request("/users/octo/orgs", { query: { per_page: 100, page: 1 } })

    assert.deepEqual(list, [{ login: "octo-org" }])
    assert.equal(calls[0].url, "https://api.github.com/users/octo/orgs?per_page=100&page=1")
  })
})

describe("createGithubApi · enrichRepos", () => {
  const restRepo = (overrides: Record<string, unknown> = {}) => ({
    id: 7,
    node_id: "R_1",
    name: "r",
    full_name: "octo/r",
    description: "desc",
    html_url: "https://github.com/octo/r",
    stargazers_count: 4,
    forks_count: 1,
    open_issues_count: 9,
    created_at: "2020-01-01T00:00:00Z",
    updated_at: "2024-01-01T00:00:00Z",
    pushed_at: "2024-02-01T00:00:00Z",
    visibility: "public",
    language: "TypeScript",
    ...overrides,
  })

  test("按 node_id 批量补齐 issue / PR / isFork，并撤销「含 PR」标记", async t => {
    const { calls, restore } = router(call => (isGraphql(call)
      ? {
        data: {
          nodes: [
            { nameWithOwner: "octo/r", isFork: true, issues: { totalCount: 2 }, pullRequests: { totalCount: 7 } },
          ],
        },
      }
      : [restRepo()]))
    t.after(restore)

    const api = createGithubApi()
    const repos = await api.repos("octo", { limit: 1 })
    // REST 列表的 open_issues_count 把 PR 也算在内：未补齐前插件不能把它当 issue 数
    assert.equal(repos[0].issue_count_includes_prs, true)
    assert.equal(repos[0].node_id, "R_1")

    const enriched = await api.enrichRepos!(repos)
    assert.equal(enriched[0].open_issue_count, 2)
    assert.equal(enriched[0].open_pull_request_count, 7)
    assert.equal(enriched[0].is_fork, true)
    assert.equal(enriched[0].issue_count_includes_prs, false)

    const enrichCall = calls.find(call => isGraphql(call))
    assert.equal(operation(enrichCall as Call), "enrich")
    assert.deepEqual(enrichCall?.body.variables.ids, ["R_1"])
    assert.match(String(enrichCall?.body.query), /nodes\(ids: \$ids\)/)
  })

  test("匹配不到节点（仓库被删 / 无权限）时保留原字段，不靠位置猜", async t => {
    const { restore } = router(call => (isGraphql(call)
      ? { data: { nodes: [null] } }
      : [restRepo(), restRepo({ id: 8, node_id: "R_2", name: "r2", full_name: "octo/r2" })]))
    t.after(restore)

    const api = createGithubApi()
    const repos = await api.repos("octo", { limit: 2 })
    const enriched = await api.enrichRepos!(repos)

    assert.equal(enriched[0].issue_count_includes_prs, true)
    assert.equal(enriched[0].open_pull_request_count, undefined)
    assert.equal(enriched[1].issue_count_includes_prs, true)
    assert.equal(enriched[1].open_pull_request_count, undefined)
  })

  test("没有 node_id 的对象原样返回，不发请求", async t => {
    const { calls, restore } = router(call => (isGraphql(call)
      ? { data: { nodes: [] } }
      : [restRepo({ node_id: undefined })]))
    t.after(restore)

    const api = createGithubApi()
    const repos = await api.repos("octo", { limit: 1 })
    const before = calls.length
    const out = await api.enrichRepos!(repos)

    assert.equal(out, repos)
    assert.equal(calls.length, before, "没有 node_id 时不应再发 GraphQL")
  })
})
