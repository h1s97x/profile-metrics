/**
 * Mock 数据源。
 * 本地无访问令牌时（或 PLUGIN_MOCK=true）用于验证渲染链路，字段结构与真实 API 一致。
 */

const DAY = 24 * 60 * 60 * 1000

function mockUser(username) {
  return {
    id: "1800000000000000000",
    username,
    nickname: username,
    avatar: "https://avatars.cnb.cool/avatar/default.png",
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
    repos: async () => [],
    starredRepos: async () => [],
  }
}
