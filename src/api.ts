/**
 * CNB Open API 客户端。
 * 文档：https://api.cnb.cool  |  服务地址取自 CNB_API_ENDPOINT（流水线内置）
 * 鉴权：Authorization: Bearer ${CNB_TOKEN}
 */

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

export interface ApiRequestOptions {
  query?: Record<string, string | number | boolean | null | undefined>
}

/** 单个接口的调用次数：calls 为逻辑调用，fetches 为真实网络请求 */
export interface ApiUsageEntry {
  pathname: string
  calls: number
  fetches: number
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
}

export function createApi({ endpoint, token, timeout = 15000 }: { endpoint: string; token?: string; timeout?: number }): Api {
  const base = endpoint.endsWith("/") ? endpoint : `${endpoint}/`

  const buildUrl = (pathname: string, query: ApiRequestOptions["query"] = {}): URL => {
    const url = new URL(pathname.replace(/^\//, ""), base)
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value))
      }
    }
    return url
  }

  // 同一进程内按 URL 复用请求。多个插件常打到同一个接口：
  // calendar / contributions / habits / score / streaks 全是 /users/{u}/calendar，
  // repositories 与 stacks 全是 /users/{u}/repos。卡片拆得越碎，重复越多。
  // 只在本次运行内有效 —— 渲染是一次性的，没有跨运行缓存的意义。
  const cache = new Map<string, Promise<any>>()
  const stats = new Map<string, ApiUsageEntry>()

  /**
   * 真正发请求的版本。
   * 对外统一走下面的 `request`（带缓存），各便捷方法引用的都是它 ——
   * 命名上把缓存版本叫 `request`，是为了让「新增便捷方法」时不会漏掉缓存。
   */
  async function uncachedRequest(pathname: string, { query = {} }: ApiRequestOptions = {}): Promise<any> {
    const url = buildUrl(pathname, query)

    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(timeout),
    })

    if (!response.ok) {
      const body = await response.text().catch(() => "")
      throw new Error(`CNB API ${response.status} ${response.statusText} — ${pathname} ${body.slice(0, 200)}`)
    }
    if (response.status === 204) return null
    return response.json()
  }

  /** 带缓存的请求：对外暴露的版本，统计也随之记录 */
  async function request(pathname: string, options: ApiRequestOptions = {}): Promise<any> {
    const url = buildUrl(pathname, options.query).toString()
    const entry = stats.get(pathname) ?? { pathname, calls: 0, fetches: 0 }
    entry.calls += 1

    let pending = cache.get(url)
    if (!pending) {
      entry.fetches += 1
      // 失败不入缓存：否则一次超时会让后续所有调用方拿到同一个错误对象
      pending = uncachedRequest(pathname, options).catch(error => {
        cache.delete(url)
        throw error
      })
      cache.set(url, pending)
    }
    stats.set(pathname, entry)
    return pending
  }

  return {
    request,
    usage: () => [...stats.values()].sort((a, b) => b.calls - a.calls || a.pathname.localeCompare(b.pathname)),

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
