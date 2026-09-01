/**
 * Mock 数据源。
 * 本地无访问令牌时（或 PLUGIN_MOCK=true）用于验证渲染链路，字段结构与真实 API 一致。
 */

const DAY = 24 * 60 * 60 * 1000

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

function mockUser(username) {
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
function mockCalendar() {
  const out = {}
  const today = new Date()
  for (let i = 364; i >= 0; i--) {
    const date = new Date(today.getTime() - i * DAY)
    const key = date.toISOString().slice(0, 10).replace(/-/g, "")
    const weekend = date.getDay() === 0 || date.getDay() === 6
    const active = Math.random() > (weekend ? 0.65 : 0.35)
    if (!active) continue
    out[key] = {
      commit_count: Math.floor(Math.random() * 12),
      pr_count: Math.random() > 0.85 ? 1 : 0,
      issues_count: Math.random() > 0.9 ? 1 : 0,
      score: Math.round(Math.random() * 30) / 10,
      valid_cr_count: Math.random() > 0.9 ? 1 : 0,
      valid_pr_count: Math.random() > 0.9 ? 1 : 0,
    }
  }
  return out
}

/**
 * 模拟仓库列表。
 * 与真实接口一致：语言在 `languages` / `second_languages` 对象里（而非 `language` 字段），
 * 且可能为空字符串 —— stacks 插件依赖这点做过滤。
 */
function mockRepos(username) {
  const specs = [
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
  return specs.map(([lang, langColor, second, secondColor, stars], index) => ({
    name: `repo-${index + 1}`,
    path: `${username}/repo-${index + 1}`,
    description: "",
    languages: { language: lang, color: langColor },
    second_languages: { language: second, color: secondColor },
    star_count: stars,
    fork_count: 0,
    web_url: "https://cnb.cool",
  }))
}

export function createMockApi() {
  return {
    request: async () => null,
    user: async username => mockUser(username),
    calendar: async () => mockCalendar(),
    activities: async () => ({
      commit_count: 1234,
      pull_request_count: 56,
      issues_count: 23,
      code_review_count: 78,
      repo_count: 42,
      group_count: 3,
      commits: [],
      pull_requests: [],
      issues: [],
      code_reviews: [],
      repos: [],
      groups: [],
    }),
    pinnedRepos: async username => [
      { name: "metrics", path: `${username}/metrics`, description: "CNB profile metrics card", language: "JavaScript", star_count: 42, fork_count: 7, web_url: "https://cnb.cool" },
      { name: "dotfiles", path: `${username}/dotfiles`, description: "My dotfiles", language: "Shell", star_count: 9, fork_count: 1, web_url: "https://cnb.cool" },
    ],
    followers: async () => [],
    following: async () => [],
    repos: async username => mockRepos(username),
    starredRepos: async () => [],
  }
}
