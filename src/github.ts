/**
 * GitHub 数据源适配器：把 GitHub 的 GraphQL + REST 归一成与 CNB 相同的 `Api` 契约。
 *
 * 为什么要归一而不是另起一套：插件（base / calendar / contributions / repositories /
 * pinned / stars / people / stacks / activity / achievements …）与模板都是按 CNB 的
 * 字段口径写的。适配器在数据源这一层把差异吃掉，15 个插件里只有 4 个需要知道
 * 「GitHub 没有活跃分口径」这件事 —— 其余全部零改动复用。
 *
 * 取数分工（与上游 lowlighter/metrics 的口径对齐，但按用户要求把列表类接口走 REST）：
 * - GraphQL：用户资料与计数、贡献日历（contributionCalendar）、按类型的区间总计
 *   （contributionsCollection）、置顶仓库（pinnedItems）——
 *   置顶**没有 REST 端点**，只能走 GraphQL，上游同样如此。
 * - REST：仓库列表（/users/{u}/repos）、Star 列表（/users/{u}/starred，
 *   用 `application/vnd.github.star+json` 拿 starred_at，等价于上游 GraphQL 的
 *   STARRED_AT 排序）、粉丝与关注（/users/{u}/followers、/following）。
 *
 * 与 CNB 的口径差异（都已在此处归一，插件无需关心）：
 * - 日历每天只有「总贡献数」，没有 commit / PR / Issue / 活跃分拆分 ——
 *   写进 `commit_count` 字段（插件按平台把标签改成 contributions），
 *   分类数据另由 `contributions()` 提供区间总计。
 * - 仓库对象没有语言色：REST 只给语言名，颜色查 github-colors.ts 的 linguist 色表。
 * - 没有次语言（second_languages）、没有 verified、没有 private_score（恒为 0）。
 * - `activities` 的计数口径是「最近 12 个月」（或 date 指定的月/日），
 *   CNB 侧是 date 维度的活跃详情。
 */

import { createCache, createJsonRequester } from "./http.ts"
import { languageColor } from "./github-colors.ts"
import type {
  Activities,
  ActivityRepoEntry,
  Api,
  ApiUser,
  Calendar,
  ContributionTotals,
  LanguageCommits,
  Person,
  Repo,
} from "./api.ts"

const DAY = 24 * 60 * 60 * 1000
/** contributionsCollection 的区间上限是一年；按 366 天切片避免边界被服务端截断 */
const MAX_RANGE_DAYS = 366
const USER_AGENT = "profile-metrics"
/** 头像内联进 SVG，尺寸取够清晰又不至于让卡片体积翻倍 */
const AVATAR_SIZE = 256
/** GitHub 最多允许置顶 6 个仓库 */
const PINNED_LIMIT = 6

const USER_QUERY = /* GraphQL */ `
  query user($login: String!, $avatarSize: Int!) {
    user(login: $login) {
      login
      name
      avatarUrl(size: $avatarSize)
      bio
      company
      location
      websiteUrl
      createdAt
      followers { totalCount }
      following { totalCount }
      repositories(privacy: PUBLIC, ownerAffiliations: OWNER) { totalCount }
      starredRepositories { totalCount }
      organizations(first: 20) { totalCount nodes { login name } }
      # 身份区元信息：上游 base 也有这三项，CNB 接口没有对应字段
      isHireable
      twitterUsername
      repositoriesContributedTo { totalCount }
    }
  }
`

const CALENDAR_QUERY = /* GraphQL */ `
  query calendar($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) {
      contributionsCollection(from: $from, to: $to) {
        contributionCalendar {
          weeks { contributionDays { contributionCount date } }
        }
      }
    }
  }
`

const TOTALS_QUERY = /* GraphQL */ `
  query totals($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) {
      contributionsCollection(from: $from, to: $to) {
        totalCommitContributions
        totalIssueContributions
        totalPullRequestContributions
        totalPullRequestReviewContributions
      }
    }
  }
`

/**
 * 按语言的提交分布：contributionsCollection 的 commitContributionsByRepository。
 *
 * 这是「最近在哪些语言上提交」唯一可靠的口径 —— 提交数来自贡献集合（服务端已聚合），
 * 语言取仓库主语言。没有主语言的仓库（纯配置 / 文档）语言名留空，由插件归到 Other。
 */
const LANGUAGE_COMMITS_QUERY = /* GraphQL */ `
  query languages($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) {
      contributionsCollection(from: $from, to: $to) {
        commitContributionsByRepository(maxRepositories: 100) {
          repository { primaryLanguage { name color } }
          contributions { totalCount }
        }
      }
    }
  }
`

const PINNED_QUERY = /* GraphQL */ `
  query pinned($login: String!, $limit: Int!) {
    user(login: $login) {
      pinnedItems(first: $limit, types: REPOSITORY) {
        nodes {
          ... on Repository {
            name
            nameWithOwner
            description
            url
            createdAt
            updatedAt
            pushedAt
            stargazerCount
            forkCount
            # Repository 没有 openIssues 字段；用 issues(states: OPEN) 只数 issue（不含 PR）
            issues(states: OPEN) { totalCount }
            # 同理没有 openPullRequests；pullRequests(states: OPEN) 只数 PR
            pullRequests(states: OPEN) { totalCount }
            isFork
            isPrivate
            primaryLanguage { name color }
            licenseInfo { name spdxId }
          }
        }
      }
    }
  }
`

/**
 * 为已筛出的仓库行补齐 REST 列表拿不到的精确计数。
 *
 * REST 的 `open_issues_count` 把 PR 也算在内，`isFork` 也没有；
 * 这两项只能走 GraphQL。用 `nodes(ids:)` 一次取回多行（而不是每个仓库发一次请求），
 * 并按 `nameWithOwner` 匹配回原对象 —— 不靠位置猜，避免节点缺失时串行错配。
 */
const ENRICH_QUERY = /* GraphQL */ `
  query enrich($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Repository {
        nameWithOwner
        isFork
        issues(states: OPEN) { totalCount }
        pullRequests(states: OPEN) { totalCount }
      }
    }
  }
`

export interface GithubApiOptions {
  /** REST 服务地址，GitHub Enterprise 形如 https://<host>/api/v3 */
  endpoint?: string
  /** GraphQL 服务地址，GitHub Enterprise 形如 https://<host>/api/graphql */
  graphqlEndpoint?: string
  token?: string
  timeout?: number
}

interface Range {
  from: Date
  to: Date
}

/** GraphQL 的 DateTime 不需要毫秒，去掉更接近官方示例 */
const iso = (date: Date): string => date.toISOString().replace(/\.\d{3}Z$/, "Z")

/** "YYYY-MM-DD" → "YYYYMMDD"，与 CNB 日历 key 口径一致 */
const dateKey = (raw: unknown): string => String(raw ?? "").slice(0, 10).replace(/-/g, "")

function yearRange(year: number, now: Date): Range {
  const from = new Date(Date.UTC(year, 0, 1))
  const end = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999))
  return { from, to: end > now ? now : end }
}

function trailingRange(days: number, now: Date): Range {
  return { from: new Date(now.getTime() - days * DAY), to: now }
}

/** 把区间切成不超过一年的连续片段：contributionsCollection 超过一年会报错 */
function splitRange({ from, to }: Range): Range[] {
  const out: Range[] = []
  if (from > to) return out

  let cursor = new Date(from)
  while (cursor <= to) {
    const end = new Date(Math.min(to.getTime(), cursor.getTime() + MAX_RANGE_DAYS * DAY - 1))
    out.push({ from: cursor, to: end })
    cursor = new Date(end.getTime() + 1)
  }
  return out
}

/** activities 的 date 参数：yyyyMMdd / yyyyMM；不传则取最近 12 个月 */
function dateRange(date: string | undefined, now: Date): Range {
  const digits = String(date ?? "").replace(/\D/g, "")

  if (digits.length >= 8) {
    const day = new Date(Date.UTC(
      Number(digits.slice(0, 4)),
      Number(digits.slice(4, 6)) - 1,
      Number(digits.slice(6, 8)),
    ))
    return { from: day, to: new Date(day.getTime() + DAY - 1) }
  }

  if (digits.length >= 6) {
    const year = Number(digits.slice(0, 4))
    const month = Number(digits.slice(4, 6)) - 1
    const end = new Date(Date.UTC(year, month + 1, 0, 23, 59, 59, 999))
    return { from: new Date(Date.UTC(year, month, 1)), to: end > now ? now : end }
  }

  return trailingRange(365, now)
}

/** REST 仓库对象 → CNB 仓库口径 */
function toRepo(raw: any, extra: Partial<Repo> = {}): Repo {
  const language = typeof raw?.language === "string" ? raw.language : ""
  const license = raw?.license
    ? (raw.license.spdx_id && raw.license.spdx_id !== "NOASSERTION" ? raw.license.spdx_id : (raw.license.name ?? ""))
    : ""

  return {
    name: raw?.name ?? "",
    path: raw?.full_name ?? "",
    id: raw?.id === undefined || raw?.id === null ? undefined : String(raw.id),
    // GraphQL 补齐计数时用 nodes(ids:) 定位仓库
    node_id: typeof raw?.node_id === "string" ? raw.node_id : undefined,
    description: raw?.description ?? "",
    license,
    star_count: Number(raw?.stargazers_count) || 0,
    fork_count: Number(raw?.forks_count) || 0,
    // GitHub 的 open_issues_count 把 PR 也算在内，比 CNB 的口径大
    open_issue_count: Number(raw?.open_issues_count) || 0,
    // 标记口径：未补齐精确值前，插件不把上面的数字当 issue 数展示
    issue_count_includes_prs: true,
    created_at: raw?.created_at ?? undefined,
    updated_at: raw?.updated_at ?? undefined,
    // last_updated_at 对应「最近一次推送」，比 updated_at（改个设置也会变）更贴近 CNB 口径
    last_updated_at: raw?.pushed_at ?? raw?.updated_at ?? undefined,
    visibility_level: raw?.visibility ?? (raw?.private ? "private" : "public"),
    web_url: raw?.html_url ?? undefined,
    // REST 不给语言色，查本地 linguist 色表；未知语言留空由插件兜底
    languages: { language, color: languageColor(language) },
    ...extra,
  }
}

const toPerson = (raw: any): Person => ({
  nickname: String(raw?.login ?? ""),
  username: String(raw?.login ?? ""),
  // CNB 的 is_following 语义不对称，people 插件一律用交集判定，这里不伪造
  is_following: false,
  freeze: false,
})

export function createGithubApi({
  endpoint = "https://api.github.com",
  graphqlEndpoint = "https://api.github.com/graphql",
  token,
  timeout = 15000,
}: GithubApiOptions = {}): Api {
  // REST 与 GraphQL 共用一份缓存与统计：同一份数据被多个插件用到时只请求一次
  const cache = createCache()
  // 显式标注为 Record<string, string>：不加标注时条件表达式会推成
  // `{ Authorization?: undefined }`，与请求层的 headers 类型不兼容
  const auth: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

  const rest = createJsonRequester({
    endpoint,
    timeout,
    label: "GitHub API",
    cache,
    headers: {
      ...auth,
      "User-Agent": USER_AGENT,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  })

  async function graphql<T>(operation: string, query: string, variables: Record<string, unknown>): Promise<T> {
    return cache.run(`/graphql ${operation}`, `graphql:${operation}:${JSON.stringify(variables)}`, async () => {
      const response = await fetch(graphqlEndpoint, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": USER_AGENT,
          ...auth,
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(timeout),
      })

      if (!response.ok) {
        const body = await response.text().catch(() => "")
        throw new Error(`GitHub GraphQL ${response.status} ${response.statusText} — ${operation} ${body.slice(0, 200)}`)
      }

      const payload = (await response.json()) as { data?: T; errors?: Array<{ message?: string }> }
      if (payload.errors?.length) {
        const message = payload.errors.map(item => item.message ?? "未知错误").join("; ")
        throw new Error(`GitHub GraphQL ${operation} — ${message.slice(0, 300)}`)
      }
      if (!payload.data) {
        throw new Error(`GitHub GraphQL ${operation} — 响应缺少 data`)
      }
      return payload.data
    })
  }

  async function totalsFor(username: string, range: Range): Promise<ContributionTotals> {
    const parts = await Promise.all(splitRange(range).map(chunk =>
      graphql<{ user: any }>("totals", TOTALS_QUERY, {
        login: username,
        from: iso(chunk.from),
        to: iso(chunk.to),
      })))

    const totals: ContributionTotals = { commits: 0, pull_requests: 0, code_reviews: 0, issues: 0 }
    for (const part of parts) {
      const collection = part.user?.contributionsCollection
      totals.commits += Number(collection?.totalCommitContributions) || 0
      totals.pull_requests += Number(collection?.totalPullRequestContributions) || 0
      totals.code_reviews += Number(collection?.totalPullRequestReviewContributions) || 0
      totals.issues += Number(collection?.totalIssueContributions) || 0
    }
    return totals
  }

  async function user(username: string): Promise<ApiUser> {
    const data = await graphql<{ user: any }>("user", USER_QUERY, { login: username, avatarSize: AVATAR_SIZE })
    const raw = data.user
    if (!raw) {
      throw new Error(`GitHub 用户不存在: ${username}`)
    }

    const repositories = Number(raw.repositories?.totalCount) || 0
    const mapped: ApiUser = {
      username: raw.login ?? username,
      nickname: raw.name || raw.login || username,
      avatar: raw.avatarUrl ?? "",
      bio: raw.bio ?? "",
      company: raw.company ?? "",
      location: raw.location ?? "",
      site: raw.websiteUrl ?? "",
      created_at: raw.createdAt ?? undefined,
      follower_count: Number(raw.followers?.totalCount) || 0,
      follow_count: Number(raw.following?.totalCount) || 0,
      // repositories 已限定 privacy: PUBLIC，因此两者同值
      public_repo_count: repositories,
      repo_count: repositories,
      stars_count: Number(raw.starredRepositories?.totalCount) || 0,
      // GitHub 的 organization 对应 CNB 的 group
      group_count: Number(raw.organizations?.totalCount) || 0,
      // verified 无对应口径：不写字段，base 插件按 false 渲染
    }

    // 身份区元信息：接口给了才写字段。缺席时不写，base 插件就不渲染这一项
    // （不猜默认值，也不把 null 的 twitterUsername 写成空串冒充「有账号」）
    if (typeof raw.isHireable === "boolean") mapped.hireable = raw.isHireable
    if (raw.twitterUsername) mapped.twitter = String(raw.twitterUsername)
    const contributed = Number(raw.repositoriesContributedTo?.totalCount)
    if (Number.isFinite(contributed) && contributed > 0) mapped.contributed_repo_count = contributed

    // 团队列表：随用户查询一次带回。公开的 `/users/{u}/orgs` 看不到私有成员身份，
    // 带自己令牌的 GraphQL `organizations` 能看到 —— 给字段就写，nodes 为空则不写，
    // groups 插件退回列表端点（与 CNB 侧同一条降级路径）
    const orgNodes = Array.isArray(raw.organizations?.nodes) ? raw.organizations.nodes : []
    const groups = orgNodes
      .map((org: any) => ({
        name: String(org?.name || org?.login || ""),
        slug: String(org?.login || org?.name || ""),
      }))
      .filter((group: { name: string }) => group.name)
    if (groups.length) mapped.group_list = groups

    return mapped
  }

  async function calendar(username: string, year?: number): Promise<Calendar> {
    const now = new Date()
    const range = year ? yearRange(year, now) : trailingRange(371, now)
    const out: Calendar = {}

    for (const chunk of splitRange(range)) {
      const data = await graphql<{ user: any }>("calendar", CALENDAR_QUERY, {
        login: username,
        from: iso(chunk.from),
        to: iso(chunk.to),
      })

      const weeks = data.user?.contributionsCollection?.contributionCalendar?.weeks ?? []
      for (const week of weeks) {
        for (const day of week?.contributionDays ?? []) {
          const count = Number(day?.contributionCount) || 0
          // 与 CNB 一致：只保留有活动的日期，缺失日期由插件补零
          if (count <= 0) continue
          out[dateKey(day?.date)] = { commit_count: count }
        }
      }
    }

    return out
  }

  async function contributions(username: string, year?: number): Promise<ContributionTotals> {
    const now = new Date()
    return totalsFor(username, year ? yearRange(year, now) : trailingRange(365, now))
  }

  /**
   * 最近 `days` 天按语言的提交数（按提交数倒序）。
   *
   * 口径：`commitContributionsByRepository` —— 服务端已按仓库聚合好提交数，
   * 这里只把同一主语言的仓库加总。没有主语言的仓库语言名留空，由插件归到 Other。
   * 区间上限与其它贡献查询一致（一年），超出时夹到上限而不是让接口报错。
   */
  async function languageCommits(username: string, days = 30): Promise<LanguageCommits[]> {
    const now = new Date()
    const span = Math.min(Math.max(1, Math.floor(Number(days) || 30)), MAX_RANGE_DAYS)
    const range = trailingRange(span, now)
    const data = await graphql<{ user: any }>("languages", LANGUAGE_COMMITS_QUERY, {
      login: username,
      from: iso(range.from),
      to: iso(range.to),
    })

    const entries = data.user?.contributionsCollection?.commitContributionsByRepository ?? []
    const totals = new Map<string, LanguageCommits>()
    for (const entry of entries) {
      const commits = Number(entry?.contributions?.totalCount) || 0
      if (commits <= 0) continue
      const primary = entry?.repository?.primaryLanguage
      const language = primary?.name ?? ""
      const row = totals.get(language) ?? { language, color: "", commits: 0 }
      row.commits += commits
      if (!row.color && primary?.color) row.color = String(primary.color)
      totals.set(language, row)
    }

    return [...totals.values()].sort((a, b) => b.commits - a.commits || a.language.localeCompare(b.language))
  }

  async function pinnedRepos(username: string): Promise<Repo[]> {
    const data = await graphql<{ user: any }>("pinned", PINNED_QUERY, { login: username, limit: PINNED_LIMIT })
    const nodes = data.user?.pinnedItems?.nodes ?? []

    return nodes.filter(Boolean).map((node: any) => {
      const language = node.primaryLanguage?.name ?? ""
      return toRepo({
        name: node.name,
        full_name: node.nameWithOwner,
        description: node.description,
        html_url: node.url,
        created_at: node.createdAt,
        updated_at: node.updatedAt,
        pushed_at: node.pushedAt,
        stargazers_count: node.stargazerCount,
        forks_count: node.forkCount,
        // 置顶仓库走 GraphQL：issues(states: OPEN) 只数 issue，不含 PR（REST 的 open_issues_count 含 PR）
        open_issues_count: node.issues?.totalCount,
        visibility: node.isPrivate ? "private" : "public",
        license: node.licenseInfo ? { spdx_id: node.licenseInfo.spdxId, name: node.licenseInfo.name } : null,
      }, {
        // GraphQL 直接给官方语言色，优先于本地色表
        languages: { language, color: node.primaryLanguage?.color || languageColor(language) },
        pinned: true,
        // 置顶仓库走 GraphQL：issues / pullRequests 都是 states: OPEN 的精确值（不含对方）
        open_pull_request_count: Number(node.pullRequests?.totalCount) || 0,
        is_fork: node.isFork === true,
        issue_count_includes_prs: false,
      })
    })
  }

  async function repos(username: string, { limit = 100, pageSize = 100, orderBy = "last_updated_at" } = {}): Promise<Repo[]> {
    // GitHub REST 只支持 created / updated / pushed 三种排序，没有按 star 数排序
    const sort = orderBy === "created_at" ? "created" : "updated"
    const perPage = Math.max(1, Math.min(100, pageSize))
    const out: Repo[] = []

    for (let page = 1; out.length < limit; page++) {
      const batch = await rest.request(`/users/${encodeURIComponent(username)}/repos`, {
        query: {
          type: "owner",
          sort,
          direction: "desc",
          per_page: Math.min(perPage, limit - out.length),
          page,
        },
      })
      if (!Array.isArray(batch) || batch.length === 0) break
      // 被平台禁用的仓库（disabled，常见于下架的 fork）REST 列表仍会返回，
      // 但 GraphQL 的仓库计数与个人主页都不算它 —— 跳过，列表条数才与身份区计数同口径
      out.push(...batch.filter((item: any) => item?.disabled !== true).map((item: unknown) => toRepo(item)))
      // 分页是否结束按原始批量判断：过滤不影响这一页还有没有下一页
      if (batch.length < perPage) break
    }

    return out.slice(0, limit)
  }

  async function starredRepos(username?: string, page = 1, pageSize = 100): Promise<Repo[]> {
    const items = await rest.request(`/users/${encodeURIComponent(username ?? "")}/starred`, {
      query: { per_page: Math.max(1, Math.min(100, pageSize)), page },
      // star+json 才会带 starred_at；普通 JSON 只返回仓库本身
      headers: { Accept: "application/vnd.github.star+json" },
    })
    if (!Array.isArray(items)) return []

    return items.map((item: any) => {
      const repo = item?.repo ?? item
      return toRepo(repo, { stared: true, star_time: item?.starred_at ?? "" })
    })
  }

  /**
   * 为已筛出的仓库行补齐精确计数（issue / PR）与 isFork。
   *
   * 只处理传进来的这几行；没有 `node_id` 的对象（GraphQL 来源、非 GitHub 对象）原样返回。
   * 按 `nameWithOwner` 匹配回原对象 —— 匹配不到（仓库被删 / 无权限）时保留原字段，
   * 不靠位置猜，避免节点缺失时把 A 的计数写到 B 上。
   */
  async function enrichRepos(repos: Repo[]): Promise<Repo[]> {
    const targets = repos
      .map((repo, index) => ({ repo, index, id: typeof repo.node_id === "string" ? repo.node_id : "" }))
      .filter(item => item.id)
    if (!targets.length) return repos

    const data = await graphql<{ nodes: Array<any> }>("enrich", ENRICH_QUERY, { ids: targets.map(item => item.id) })
    const byName = new Map<string, any>()
    for (const node of Array.isArray(data.nodes) ? data.nodes : []) {
      const name = typeof node?.nameWithOwner === "string" ? node.nameWithOwner.toLowerCase() : ""
      if (name) byName.set(name, node)
    }

    const out = [...repos]
    for (const target of targets) {
      const node = byName.get(String(target.repo.path ?? "").toLowerCase())
      if (!node) continue
      out[target.index] = {
        ...target.repo,
        open_issue_count: Number(node.issues?.totalCount) || 0,
        open_pull_request_count: Number(node.pullRequests?.totalCount) || 0,
        is_fork: node.isFork === true,
        // 计数已换成精确值，撤销「含 PR」标记
        issue_count_includes_prs: false,
      }
    }
    return out
  }

  async function relations(kind: "followers" | "following", username?: string, page = 1, pageSize = 100): Promise<Person[]> {
    // 不给用户名时取「当前令牌的用户」，与上游 viewer 的口径一致
    const pathname = username ? `/users/${encodeURIComponent(username)}/${kind}` : `/user/${kind}`
    const list = await rest.request(pathname, { query: { per_page: Math.max(1, Math.min(100, pageSize)), page } })
    return Array.isArray(list) ? list.map(toPerson) : []
  }

  async function activities(username: string, date?: string): Promise<Activities> {
    const now = new Date()
    const range = dateRange(date, now)

    const [totals, created, profile] = await Promise.all([
      totalsFor(username, range),
      repos(username, { limit: 100, orderBy: "created_at" }),
      user(username),
    ])

    // CNB 的 activities.repos 是「这段时间里新建的仓库」，这里按 created_at 过滤
    const inRange = created.filter(repo => {
      const time = Date.parse(repo.created_at ?? "")
      return Number.isFinite(time) && time >= range.from.getTime() && time <= range.to.getTime()
    })

    const entries: ActivityRepoEntry[] = inRange.map(repo => {
      // 与 CNB 一致：活动详情里的仓库对象不含 web_url 与 access
      const detail = { ...repo } as Record<string, unknown>
      delete detail.web_url
      delete detail.access
      return {
        create_at: repo.created_at ?? "",
        detail: detail as ActivityRepoEntry["detail"],
        exposed_repo_path: repo.path,
        repo_unaccessible: false,
        visibility_level: repo.visibility_level ?? "public",
        freeze: false,
      }
    })

    return {
      repo_count: inRange.length,
      group_count: profile.group_count ?? 0,
      pull_request_count: totals.pull_requests,
      issues_count: totals.issues,
      commit_count: totals.commits,
      code_review_count: totals.code_reviews,
      // GitHub 没有私有活跃分口径，恒为 0 而不是编造
      private_score: 0,
      repos: entries,
      groups: [],
      commits: [],
      pull_requests: [],
      issues: [],
      code_reviews: [],
    }
  }

  return {
    request: (pathname, options) => rest.request(pathname, options),
    usage: () => cache.usage(),
    // 每日只有总贡献数：calendar 插件据此把 pr / issues / score 降级为 all
    capabilities: { dailyMetrics: ["commits", "all"], contributionTotals: true },
    contributions,
    languageCommits,
    enrichRepos,
    user,
    calendar,
    activities,
    pinnedRepos,
    followers: (username?: string, page = 1, pageSize = 100) => relations("followers", username, page, pageSize),
    following: (username?: string, page = 1, pageSize = 100) => relations("following", username, page, pageSize),
    repos,
    starredRepos,
  }
}
