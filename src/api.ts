/**
 * CNB Open API 客户端。
 * 文档：https://api.cnb.cool  |  服务地址取自 CNB_API_ENDPOINT（流水线内置）
 * 鉴权：Authorization: Bearer ${CNB_TOKEN}
 *
 * 与 GitHub 适配器（github.ts）共用 http.ts 的请求层：
 * 缓存、统计、报错格式只写一份，两个数据源不会各自漂移。
 */

import { createJsonRequester } from "./http.ts"
import type { ApiRequestOptions, ApiUsageEntry } from "./http.ts"

// 请求层类型对外仍从本模块导出：插件与测试历史上都从 api.ts 引用
export type { ApiRequestOptions, ApiUsageEntry } from "./http.ts"

/** 语言对象：名称 + 官方色。两项都可能为空字符串 */
export interface RepoLanguages {
  language: string
  color: string
}

/**
 * 仓库对象。
 * 实测：`/repos`、`/pinned-repos`、`/stared-repos` 三者**同构**，
 * 后两者额外带 pinned / stared / access 状态字段。
 * 字段多为可选 —— 接口可能缺字段，活动详情里还会少 web_url / access。
 */
export interface Repo {
  name: string
  path: string
  id?: string
  description?: string
  license?: string
  star_count?: number
  fork_count?: number
  open_issue_count?: number
  /**
   * 开放 PR 数。
   * CNB 的仓库对象直接带；GitHub 的 REST 列表没有，需要 `enrichRepos` 走 GraphQL 补齐。
   */
  open_pull_request_count?: number
  /**
   * 是否为 fork。
   * 只有 GitHub GraphQL 的 `isFork` 给得出；CNB 的仓库对象无此字段，插件按 false 处理。
   */
  is_fork?: boolean
  /**
   * GitHub REST 列表的 `open_issues_count` 把 PR 也算在内。
   * 为 true 时插件不把该字段当 issue 数展示；`enrichRepos` 补齐精确值后清除。
   */
  issue_count_includes_prs?: boolean
  /** GitHub 全局节点 ID（`nodes(ids:)` 补齐计数时定位仓库用） */
  node_id?: string
  created_at?: string
  updated_at?: string
  last_updated_at?: string
  visibility_level?: string
  web_url?: string
  languages?: Partial<RepoLanguages>
  second_languages?: Partial<RepoLanguages>
  pinned?: boolean
  pinned_time?: string
  stared?: boolean
  star_time?: string
  access?: string
  [key: string]: unknown
}

/** 团队项：GitHub organization / CNB group */
export interface ApiGroup {
  name: string
  slug: string
  repos?: string
}

export interface ApiUser {
  username: string
  id?: string
  nickname?: string
  avatar?: string
  bio?: string
  company?: string
  location?: string
  site?: string
  email?: string
  created_at?: string
  follower_count?: number
  follow_count?: number
  repo_count?: number
  public_repo_count?: number
  stars_count?: number
  group_count?: number
  verified?: number
  /**
   * 是否开放招聘（GitHub `isHireable`）。
   * CNB 的用户接口没有这一项 —— 字段缺席时 base 插件不渲染它，不猜。
   */
  hireable?: boolean
  /** Twitter / X 用户名，不带 @（GitHub `twitterUsername`） */
  twitter?: string
  /** 贡献过的仓库数，不含自己的仓库（GitHub `repositoriesContributedTo.totalCount`） */
  contributed_repo_count?: number
  /**
   * 所属团队列表。
   * GitHub 由 GraphQL `user.organizations` 随用户查询一次带回（含私有成员身份，
   * 公开列表端点 `/users/{u}/orgs` 看不到）；CNB 的用户接口没有这一项 ——
   * 字段缺席时 groups 插件退回列表端点，拿不到再退化成计数。
   */
  group_list?: ApiGroup[]
}

/** 日历中的单日活跃记录 */
export interface CalendarEntry {
  commit_count?: number
  pr_count?: number
  issues_count?: number
  score?: number
  valid_cr_count?: number
  valid_pr_count?: number
  [metric: string]: number | undefined
}

/** key 为 YYYYMMDD，且只含「有活动」的日期 */
export type Calendar = Record<string, CalendarEntry>

/** 粉丝 / 关注列表项。实测只有 4 个字段，不含 avatar */
export interface Person {
  nickname: string
  username: string
  is_following: boolean
  freeze: boolean
}

/** 活跃详情里的仓库：比 /repos 少 web_url 与 access */
export type ActivityRepoDetail = Omit<Repo, "web_url" | "access">

/** 活跃详情里的 commit：detail 只有 path，time 是数字而非时间戳 */
export interface ActivityCommit {
  time: number
  detail: { path: string }
  exposed_repo_path: string
  repo_unaccessible: boolean
  visibility_level: string
  freeze: boolean
}

export interface ActivityRepoEntry {
  create_at: string
  detail: ActivityRepoDetail
  exposed_repo_path: string
  repo_unaccessible: boolean
  visibility_level: string
  freeze: boolean
}

export interface Activities {
  repo_count: number
  group_count: number
  pull_request_count: number
  issues_count: number
  commit_count: number
  code_review_count: number
  private_score: number
  repos: ActivityRepoEntry[]
  groups: unknown[]
  commits: ActivityCommit[]
  pull_requests: unknown[]
  issues: unknown[]
  code_reviews: unknown[]
}

/**
 * 按类型的贡献总计（GitHub `contributionsCollection` 独有）。
 *
 * CNB 的日历每天就带分类计数，按天累加即可；GitHub 的日历只有每日总数，
 * 分类只有区间总计 —— 因此单独提供一个能力，插件按需选用。
 */
export interface ContributionTotals {
  commits: number
  pull_requests: number
  code_reviews: number
  issues: number
}

/**
 * 按语言的提交分布（GitHub `commitContributionsByRepository` 独有）。
 *
 * CNB 的活跃详情只给 commit 的 `path`，没有语言维度，因此只有 GitHub 适配器实现。
 * `language` 为空串表示「仓库没有主语言」（纯配置 / 文档仓库），由插件决定怎么展示。
 */
export interface LanguageCommits {
  language: string
  color: string
  commits: number
}

/** 数据源能力声明：插件据此降级，而不是靠平台名硬编码 */
export interface ApiCapabilities {
  /**
   * 每日日历里可用的口径（calendar 插件 metric 的取值）。
   * 未声明视为全部可用 —— CNB 侧不做限制。
   */
  dailyMetrics?: string[]
  /** 是否提供按类型的区间总计（GitHub 独有） */
  contributionTotals?: boolean
}

export interface Api {
  request(pathname: string, options?: ApiRequestOptions): Promise<any>
  user(username: string): Promise<ApiUser>
  calendar(username: string, year?: number): Promise<Calendar>
  activities(username: string, date?: string): Promise<Activities>
  pinnedRepos(username: string): Promise<Repo[]>
  followers(username?: string, page?: number, pageSize?: number): Promise<Person[]>
  following(username?: string, page?: number, pageSize?: number): Promise<Person[]>
  repos(username: string, options?: { limit?: number; pageSize?: number; orderBy?: string }): Promise<Repo[]>
  starredRepos(username?: string, page?: number, pageSize?: number): Promise<Repo[]>
  /** 各接口的调用统计（可选：mock 数据源不实现） */
  usage?(): ApiUsageEntry[]
  /** 数据源能力（可选：mock 数据源不实现） */
  capabilities?: ApiCapabilities
  /** 按类型的贡献总计（仅 GitHub 实现） */
  contributions?(username: string, year?: number): Promise<ContributionTotals>
  /**
   * 最近一段时间按语言的提交数（可选：仅 GitHub 实现）。
   *
   * habits 插件用它画「最近在哪些语言上提交」这张图；未实现时插件不出这张图，
   * 而不是拿仓库主语言去冒充提交分布。
   */
  languageCommits?(username: string, days?: number): Promise<LanguageCommits[]>
  /**
   * 为**已经决定要展示的那几行**补齐列表接口拿不到的字段（可选：仅 GitHub 实现）。
   *
   * GitHub 的 REST 仓库列表只给 `open_issues_count`（含 PR），issue / PR 的精确值与
   * `isFork` 只能走 GraphQL。实现方只补传进来的这几行，不为整份列表发请求。
   * 未实现时插件直接用列表接口的原样字段。
   */
  enrichRepos?(repos: Repo[]): Promise<Repo[]>
}

export function createApi({ endpoint, token, timeout = 15000 }: { endpoint: string; token?: string; timeout?: number }): Api {
  // 同一进程内按 URL 复用请求。多个插件常打到同一个接口：
  // calendar / contributions / habits / score / streaks 全是 /users/{u}/calendar，
  // repositories 与 stacks 全是 /users/{u}/repos。卡片拆得越碎，重复越多。
  const { request, usage } = createJsonRequester({
    endpoint,
    timeout,
    label: "CNB API",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })

  return {
    request,
    usage,
    // CNB 日历每天带全部分类计数，无需降级
    capabilities: { dailyMetrics: ["commits", "pr", "issues", "score", "all"], contributionTotals: false },

    /** 用户详情：头像/bio/公司/关注数/仓库数/Star 数等 */
    user: (username: string) => request(`/users/${encodeURIComponent(username)}`),

    /**
     * 活跃点日历。
     * 返回 { "YYYYMMDD": { commit_count, pr_count, issues_count, score,
     *                      valid_cr_count, valid_pr_count } }
     * 注意：只含「有活动」的日期，缺失日期需调用方补零；
     * 也不保证覆盖整年，无数据的年份返回空对象。
     */
    calendar: (username: string, year?: number) =>
      request(`/users/${encodeURIComponent(username)}/calendar`, { query: { year } }),

    /** 动态活跃详情，date 格式 yyyyMM 或 yyyyMMdd */
    activities: (username: string, date?: string) =>
      request(`/users/${encodeURIComponent(username)}/activities`, { query: { date } }),

    /** 仓库墙（置顶仓库） */
    pinnedRepos: (username: string) => request(`/users/${encodeURIComponent(username)}/pinned-repos`),

    /** 粉丝列表 */
    followers: (username?: string, page = 1, pageSize = 100) =>
      request(`/users/${encodeURIComponent(username ?? "")}/followers`, { query: { page, page_size: pageSize } }),

    /** 关注列表 */
    following: (username?: string, page = 1, pageSize = 100) =>
      request(`/users/${encodeURIComponent(username ?? "")}/following`, { query: { page, page_size: pageSize } }),

    /** 分页拉取仓库，直到达到 limit */
    async repos(username: string, { limit = 100, pageSize = 100, orderBy = "last_updated_at" } = {}) {
      const out: Repo[] = []
      for (let page = 1; out.length < limit; page++) {
        const batch = await request(`/users/${encodeURIComponent(username)}/repos`, {
          query: { page, page_size: Math.min(pageSize, limit - out.length), desc: true, order_by: orderBy },
        })
        if (!Array.isArray(batch) || batch.length === 0) break
        out.push(...batch)
        if (batch.length < pageSize) break
      }
      return out.slice(0, limit)
    },

    /** Star 的仓库 */
    starredRepos: (username?: string, page = 1, pageSize = 100) =>
      request(`/users/${encodeURIComponent(username ?? "")}/stared-repos`, { query: { page, page_size: pageSize } }),
  }
}
