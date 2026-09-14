import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { createMockApi } from "../src/mock.ts"
import type { Person, Repo } from "../src/api.ts"

/**
 * 锁定 mock 与真实接口的**结构**一致性。
 *
 * 为什么需要：mock 是全项目唯一的数据源 —— 本地调试、CI、76 个测试都走它。
 * 一旦结构与真实接口不符，会出现"本地正常、线上报错"，且测试全绿也发现不了
 * （测试用的正是这份 mock）。此前 followers / following / starredRepos 返回空数组、
 * pinnedRepos 是手写 2 条，就属于这种情况。
 *
 * 下方每条断言都对应一次真实请求实测，注释标明了它与真实接口的差异点。
 * 改 mock 时这里失败，请先重新核对接口，不要直接改断言。
 */
const api = createMockApi()
const USER = "someone"

describe("仓库对象（/repos 与 /pinned-repos、/stared-repos 同构）", () => {
  const required = [
    "id", "name", "visibility_level", "created_at", "updated_at", "description",
    "license", "star_count", "fork_count", "last_updated_at", "web_url", "path",
    "languages", "second_languages",
  ]

  for (const [name, call] of [
    ["repos", () => api.repos(USER)],
    ["pinnedRepos", () => api.pinnedRepos(USER)],
    ["starredRepos", () => api.starredRepos(USER)],
  ] as Array<[string, () => Promise<Repo[]>]>) {
    test(`${name} 返回完整仓库字段`, async () => {
      const list = await call()
      assert.ok(Array.isArray(list) && list.length > 0, `${name} 不应为空，否则覆盖不到插件逻辑`)

      for (const repo of list) {
        for (const field of required) {
          assert.ok(field in repo, `${name} 缺少字段 ${field}`)
        }
        // 语言是对象而非 swagger 声明的 language 字符串，且可能为空
        assert.equal(typeof repo.languages, "object")
        assert.ok(repo.languages && "language" in repo.languages && "color" in repo.languages)
        assert.equal(typeof repo.languages.language, "string")
      }
    })
  }

  test("三者共用同一套结构，只有状态字段不同", async () => {
    const [repo, pinned, starred] = await Promise.all([
      api.repos(USER), api.pinnedRepos(USER), api.starredRepos(USER),
    ])
    const keys = (list: Repo[]) => Object.keys(list[0]).sort().join(",")
    assert.equal(keys(repo), keys(pinned))
    assert.equal(keys(repo), keys(starred))
  })

  test("pinned-repos 带置顶标记与置顶时间", async () => {
    const list = await api.pinnedRepos(USER)
    assert.ok(list.every(repo => repo.pinned === true))
    // 真实返回里未置顶时 pinned_time 是零值时间，不是 null
    assert.ok(list.every(repo => /^\d{4}-\d{2}-\d{2}T/.test(repo.pinned_time ?? "")))
  })

  test("stared-repos 的 owner 是别人，access 不是 Owner", async () => {
    const list = await api.starredRepos(USER)
    assert.ok(list.every(repo => repo.access === "Unknown"))
    assert.ok(list.every(repo => repo.stared === true))
    // 若写成自己的 path，插件按归属做的判断会失真
    assert.ok(list.every(repo => !repo.path.startsWith(`${USER}/`)))
  })

  test("普通仓库不置顶，时间字段为零值", async () => {
    const list = await api.repos(USER)
    assert.ok(list.every(repo => repo.pinned === false))
    assert.ok(list.every(repo => repo.pinned_time === "0001-01-01T00:00:00Z"))
  })
})

describe("粉丝 / 关注列表", () => {
  for (const [name, call] of [
    ["followers", () => api.followers(USER)],
    ["following", () => api.following(USER)],
  ] as Array<[string, () => Promise<Person[]>]>) {
    test(`${name} 结构与真实接口一致`, async () => {
      const list = await call()
      assert.ok(list.length > 0, `${name} 不应为空数组 —— 此前就是空数组，从未被验证`)

      for (const person of list) {
        // 真实返回只有 4 个字段
        assert.deepEqual(Object.keys(person).sort(), ["freeze", "is_following", "nickname", "username"])
        // 不含 avatar：做不出上游 people 插件那种头像墙，除非 N+1 请求
        assert.ok(!("avatar" in person))
      }
    })
  }
})

describe("活跃详情", () => {
  test("顶层字段齐全，含此前遗漏的 private_score", async () => {
    const data = await api.activities(USER)
    assert.deepEqual(Object.keys(data).sort(), [
      "code_review_count", "code_reviews", "commit_count", "commits",
      "group_count", "groups", "issues", "issues_count",
      "private_score", "pull_request_count", "pull_requests", "repo_count", "repos",
    ])
  })

  test("commits[].detail 只有 path，不是完整 commit 对象", async () => {
    const { commits } = await api.activities(USER)
    assert.ok(commits.length > 0, "commits 不应为空 —— 此前就是空数组")
    for (const commit of commits) {
      assert.deepEqual(Object.keys(commit.detail), ["path"])
      // time 是数字，不是时间戳
      assert.equal(typeof commit.time, "number")
    }
  })

  test("repos[].detail 比 /repos 少 web_url 与 access", async () => {
    const { repos } = await api.activities(USER)
    const repo = await api.repos(USER).then(list => list[0])

    assert.ok(repos.length > 0)
    for (const item of repos) {
      assert.deepEqual(Object.keys(item).sort(), [
        "create_at", "detail", "exposed_repo_path", "freeze", "repo_unaccessible", "visibility_level",
      ])
      const detail = item.detail as Record<string, unknown>
      assert.ok(!("web_url" in detail), "activities 的仓库详情不含 web_url")
      assert.ok(!("access" in detail), "activities 的仓库详情不含 access")
      // 其余字段应与 /repos 一致
      assert.ok("languages" in detail && "path" in detail)
    }
    assert.ok("web_url" in repo)
  })
})

describe("用户信息", () => {
  test("包含插件依赖的统计字段", async () => {
    const user = await api.user(USER)
    for (const field of ["username", "nickname", "avatar", "bio", "company", "location", "site", "created_at", "follower_count", "follow_count", "repo_count", "public_repo_count", "stars_count", "group_count", "verified"]) {
      assert.ok(field in user, `缺少字段 ${field}`)
    }
  })

  test("avatar 为内联 data URI", async () => {
    // 与真实接口的有意差异：真实返回可能是空字符串，
    // 但 mock 要能验证头像渲染链路，故固定在内联成功路径上。
    // 插件侧必须自行兜底空值 —— 见 utils.toDataUri
    const user = await api.user(USER)
    assert.ok(user.avatar?.startsWith("data:image/"))
  })
})

describe("日历", () => {
  test("key 为 YYYYMMDD 且只含有活动的日期", async () => {
    const calendar = await api.calendar(USER)
    const keys = Object.keys(calendar)
    assert.ok(keys.length > 0)

    for (const [key, value] of Object.entries(calendar)) {
      assert.match(key, /^\d{8}$/)
      // 与真实接口一致：只返回有活动的日期，插件需自行补零
      const total = (value.commit_count ?? 0) + (value.pr_count ?? 0) + (value.issues_count ?? 0)
        + (value.valid_pr_count ?? 0) + (value.valid_cr_count ?? 0) + (value.score ?? 0)
      assert.ok(total > 0, `${key} 无活动，不应出现在返回里`)
    }
  })
})
