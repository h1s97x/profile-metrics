/**
 * Mock 数据源。
 * 本地无访问令牌时（或 PLUGIN_MOCK=true）用于验证渲染链路，字段结构与真实 API 一致。
 */

import type {
  Activities,
  ActivityCommit,
  ActivityRepoDetail,
  Api,
  ApiUser,
  Calendar,
  CalendarEntry,
  Person,
  Repo,
} from "./api.ts"

const DAY = 24 * 60 * 60 * 1000
/** 未置顶 / 未 star 时接口返回的零值时间，不是 null */
const ZERO_TIME = "0001-01-01T00:00:00Z"

/**
 * 内联头像。
 * 不用外链地址：mock 模式用于本地与 CI 冒烟测试，应完全离线 ——
 * 否则每次运行都要发一次必然失败的请求，日志里还会出现网络告警。
 * toDataUri 对 data: 开头的地址原样返回，因此走的仍是「内联成功」路径。
 */
const MOCK_AVATAR = "data:image/svg+xml;base64,"
  + Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96">`
    + `<rect width="96" height="96" fill="#4c6ef5"/>`
    + `<circle cx="48" cy="36" r="17" fill="#ffffff"/>`
    + `<path d="M14 96c0-19 15-32 34-32s34 13 34 32z" fill="#ffffff"/>`
    + `</svg>`,
  ).toString("base64")

/**
 * @param username 目标用户名
 *
 * 与真实接口的一处**有意**差异：`avatar` 用内联 data URI，而真实接口可能返回空字符串
 * （实测某账号的 avatar 就是 ""）。
 * mock 的核心用途是验证渲染链路与离线跑测试，头像内联是这条链路的一环，
 * 用空串会让卡片固定显示占位图，反而掩盖问题。
 * 但插件必须假设 avatar 为空的情况 —— 见 base 插件的 `toDataUri` 兜底。
 */
function mockUser(username: string): ApiUser {
  return {
    id: "1800000000000000000",
    username,
    nickname: username,
    avatar: MOCK_AVATAR,
    bio: "Building things on CNB.",
    company: "@cnb",
    location: "Shenzhen, China",
    site: "https://cnb.cool",
    email: "",
    created_at: new Date(Date.now() - 900 * DAY).toISOString(),
    follower_count: 128,
    follow_count: 64,
    repo_count: 42,
    public_repo_count: 30,
    stars_count: 512,
    group_count: 3,
    verified: 1,
  }
}

/**
 * 模拟 CNB 日历返回。
 * 与真实接口一致：
 * - key 为 YYYYMMDD（无连字符）
 * - 只包含有活动的日期，缺失的日期需由插件补零
 */
function mockCalendar(): Calendar {
  const out: Calendar = {}
  const today = new Date()
  for (let i = 364; i >= 0; i--) {
    const date = new Date(today.getTime() - i * DAY)
    const key = date.toISOString().slice(0, 10).replace(/-/g, "")
    const weekend = date.getDay() === 0 || date.getDay() === 6
    const active = Math.random() > (weekend ? 0.65 : 0.35)
    if (!active) continue

    const entry: CalendarEntry = {
      commit_count: Math.floor(Math.random() * 12),
      pr_count: Math.random() > 0.85 ? 1 : 0,
      issues_count: Math.random() > 0.9 ? 1 : 0,
      score: Math.round(Math.random() * 30) / 10,
      valid_cr_count: Math.random() > 0.9 ? 1 : 0,
      valid_pr_count: Math.random() > 0.9 ? 1 : 0,
    }
    // 极端情况下所有字段可能随机出 0，那就与「只返回有活动的日期」矛盾，
    // 也会让依赖该语义的断言时好时坏。补一个最小的非零值。
    if (Object.values(entry).reduce<number>((sum, n) => sum + (n ?? 0), 0) === 0) entry.score = 0.1

    out[key] = entry
  }
  return out
}

interface MockRepoOptions {
  name: string
  index?: number
  language?: string
  color?: string
  second?: string
  secondColor?: string
  stars?: number
  forks?: number
  issues?: number
  pulls?: number
  description?: string
  pinned?: boolean
  stared?: boolean
  access?: string
  starTime?: string
}

/**
 * 仓库对象工厂。
 *
 * 实测结论：`/repos`、`/pinned-repos`、`/stared-repos` 三者**同构**，
 * 后两者额外带 `pinned` / `stared` / `access` 状态字段。
 * 因此共用一份结构，避免三处手写各自漂移。
 *
 * 语言在 `languages` / `second_languages` 对象里（而非 swagger 声明的 `language` 字段），
 * 且可能为空字符串 —— stacks 插件依赖这点做过滤。
 */
function mockRepo(username: string, { index = 1, name, language = "", color = "", second = "", secondColor = "", stars = 0, forks = 0, issues = 0, pulls = 0, description = "", pinned = false, stared = false, access = "Owner", starTime = "" }: MockRepoOptions): Repo {
  const path = `${username}/${name}`
  const touched = new Date(Date.now() - index * DAY).toISOString()

  return {
    id: String(2000000000000000000 + index),
    name,
    freeze: false,
    status: 0,
    visibility_level: "Public",
    flags: "Unknown",
    created_at: new Date(Date.now() - 200 * DAY).toISOString(),
    updated_at: touched,
    description,
    site: "",
    topics: "",
    license: "MIT",
    display_module: { activity: true, contributors: true, release: true },
    star_count: stars,
    fork_count: forks,
    mark_count: 0,
    npc_created_pull_count: 0,
    npc_merged_pull_count: 0,
    npc_builded_count: 0,
    last_updated_at: touched,
    web_url: `https://cnb.cool/${path}`,
    path,
    tags: null,
    open_issue_count: issues,
    open_pull_request_count: pulls,
    languages: { language, color },
    second_languages: { language: second, color: secondColor },
    last_update_username: username,
    last_update_nickname: username,
    access,
    stared,
    star_time: starTime || (stared ? touched : ZERO_TIME),
    pinned,
    pinned_time: pinned ? touched : ZERO_TIME,
  }
}

/** [主语言, 主色, 次语言, 次色, star 数] */
const REPO_SPECS: Array<[string, string, string, string, number]> = [
  ["TypeScript", "#3178c6", "JavaScript", "#f1e05a", 12],
  ["Python", "#3572A5", "", "", 8],
  ["Go", "#00ADD8", "Shell", "#89e051", 5],
  ["Rust", "#dea584", "", "", 4],
  ["JavaScript", "#f1e05a", "CSS", "#563d7c", 3],
  ["TypeScript", "#3178c6", "", "", 3],
  ["Shell", "#89e051", "", "", 2],
  ["Python", "#3572A5", "Dockerfile", "#384d54", 2],
  ["HTML", "#e34c26", "", "", 1],
  ["", "", "", "", 0],
]

/**
 * 每个仓库的描述与开放计数。
 *
 * 仓库行要同时覆盖「有描述 / 无描述」与「计数为 0 / 非 0」两种形态：
 * 计数为 0 也要画出来（与上游一致），所以这里刻意留了 0 值；
 * 描述留空则让行高走「无描述行」那条分支。
 */
const REPO_NOTES: Array<{ description: string; issues: number; pulls: number; forks: number }> = [
  { description: "Profile metrics cards for GitHub and CNB — pure SVG, no Puppeteer.", issues: 12, pulls: 3, forks: 4 },
  { description: "Command line toolkit for CNB pipelines.", issues: 3, pulls: 1, forks: 1 },
  { description: "Tiny Go helpers for badge generation.", issues: 0, pulls: 0, forks: 2 },
  { description: "", issues: 1, pulls: 0, forks: 0 },
  { description: "Docs site built with a static generator.", issues: 5, pulls: 2, forks: 1 },
  { description: "", issues: 0, pulls: 1, forks: 0 },
  { description: "Shell snippets for CI bootstrapping.", issues: 2, pulls: 0, forks: 3 },
  { description: "Docker images for reproducible builds.", issues: 0, pulls: 0, forks: 0 },
  { description: "", issues: 4, pulls: 1, forks: 0 },
  { description: "", issues: 0, pulls: 0, forks: 0 },
]

const fromSpec = (username: string, prefix: string, extra: { pinned?: boolean; stared?: boolean } = {}): Repo[] =>
  REPO_SPECS.map(([language, color, second, secondColor, stars], index) =>
    mockRepo(username, { index: index + 1, name: `${prefix}-${index + 1}`, language, color, second, secondColor, stars, ...REPO_NOTES[index], ...extra }))

/** 用户自己的仓库列表 */
function mockRepos(username: string): Repo[] {
  return fromSpec(username, "repo")
}

/** 置顶仓库：数量少，且 pinned / stared 均为 true */
function mockPinnedRepos(username: string): Repo[] {
  return fromSpec(username, "pinned", { pinned: true, stared: true }).slice(0, 3)
}

/**
 * star 过的仓库。
 * 关键差异：`path` 的 owner 是**别人**，`access` 为 "Unknown" 而非 "Owner" ——
 * 若 mock 里也写成自己的仓库，插件按 path 归属做的判断就会失真。
 */
function mockStarredRepos(username: string): Repo[] {
  const specs = REPO_SPECS.slice(0, 4)
  return specs.map(([language, color, second, secondColor, stars], index) =>
    mockRepo(`upstream-${index + 1}`, {
      index: index + 1,
      name: `starred-${index + 1}`,
      language, color, second, secondColor,
      stars: stars * 10,
      ...REPO_NOTES[index],
      access: "Unknown",
      stared: true,
      // 刻意让返回顺序与 Star 时间相反：真实接口同样不保证二者一致，
      // 这样 stars 插件的 recent 排序在 mock 下能看出来是真的生效了
      starTime: new Date(Date.now() - (specs.length - index) * DAY).toISOString(),
    }))
}

/**
 * 粉丝 / 关注列表。
 * 实测返回只有 4 个字段，**不含 avatar** —— 与上游 GitHub 不同，
 * 意味着做不出 people 插件那种头像墙
 * （除非对每个用户再单独请求一次 /users/{username}，那是 N+1 请求）。
 */
function mockPeople(prefix: string, count: number): Person[] {
  return Array.from({ length: count }, (_, index) => ({
    nickname: `${prefix}-${index + 1}`,
    username: `${prefix}-${index + 1}`,
    is_following: true,
    freeze: false,
  }))
}

/**
 * 活跃详情。
 * 实测要点：
 * - 顶层有 `private_score`，此前漏了
 * - `commits[].detail` 里**只有 path**，不是完整 commit 对象；`time` 是数字而非时间戳
 * - `repos[].detail` 比 `/repos` 返回的仓库对象少 `web_url` / `access`
 */
function mockActivities(username: string): Activities {
  const detail = (index: number): ActivityRepoDetail => {
    const [language, color] = REPO_SPECS[index]
    const repo = mockRepo(username, { index: index + 1, name: `repo-${index + 1}`, language, color, stars: index, ...REPO_NOTES[index] })
    // 与真实接口一致：activities 里的仓库详情不含 web_url 与 access
    delete repo.web_url
    delete repo.access
    return repo
  }

  return {
    repo_count: 3,
    group_count: 0,
    pull_request_count: 20,
    issues_count: 17,
    commit_count: 58,
    code_review_count: 17,
    private_score: 0,
    repos: Array.from({ length: 3 }, (_, index) => ({
      create_at: new Date(Date.now() - (index + 1) * 30 * DAY).toISOString(),
      detail: detail(index),
      exposed_repo_path: "",
      repo_unaccessible: false,
      visibility_level: "Public",
      freeze: false,
    })),
    groups: [],
    commits: Array.from({ length: 5 }, (_, index): ActivityCommit => ({
      time: index + 1,
      detail: { path: `${username}/repo-1` },
      exposed_repo_path: "",
      repo_unaccessible: false,
      visibility_level: "Public",
      freeze: false,
    })),
    pull_requests: [],
    issues: [],
    code_reviews: [],
  }
}

export function createMockApi(): Api {
  return {
    request: async () => null,
    user: async (username: string) => mockUser(username),
    calendar: async () => mockCalendar(),
    activities: async (username: string) => mockActivities(username),
    pinnedRepos: async (username: string) => mockPinnedRepos(username),
    followers: async () => mockPeople("follower", 5),
    // 前两条复用粉丝：真实账号里互关很常见，若两组数据毫无交集，
    // people 插件的互关分支就永远覆盖不到（此前正是如此）
    following: async () => [...mockPeople("follower", 2), ...mockPeople("following", 3)],
    repos: async (username: string) => mockRepos(username),
    starredRepos: async (username: string) => mockStarredRepos(username),
  }
}
