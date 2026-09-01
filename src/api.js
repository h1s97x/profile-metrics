/**
 * CNB Open API 客户端。
 * 文档：https://api.cnb.cool  |  服务地址取自 CNB_API_ENDPOINT（流水线内置）
 * 鉴权：Authorization: Bearer ${CNB_TOKEN}
 */

export function createApi({ endpoint, token, timeout = 15000 }) {
  async function request(pathname, { query = {} } = {}) {
    const url = new URL(pathname.replace(/^\//, ""), endpoint.endsWith("/") ? endpoint : `${endpoint}/`)
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value))
      }
    }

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

  return {
    request,

    /** 用户详情：头像/bio/公司/关注数/仓库数/Star 数等 */
    user: username => request(`/users/${encodeURIComponent(username)}`),

    /**
     * 活跃点日历。
     * 返回 { "YYYYMMDD": { commit_count, pr_count, issues_count, score,
     *                      valid_cr_count, valid_pr_count } }
     * 注意：只含「有活动」的日期，缺失日期需调用方补零；
     * 也不保证覆盖整年，无数据的年份返回空对象。
     */
    calendar: (username, year) => request(`/users/${encodeURIComponent(username)}/calendar`, { query: { year } }),

    /** 动态活跃详情，date 格式 yyyyMM 或 yyyyMMdd */
    activities: (username, date) => request(`/users/${encodeURIComponent(username)}/activities`, { query: { date } }),

    /** 仓库墙（置顶仓库） */
    pinnedRepos: username => request(`/users/${encodeURIComponent(username)}/pinned-repos`),

    /** 粉丝列表 */
    followers: (username, page = 1, pageSize = 100) =>
      request(`/users/${encodeURIComponent(username)}/followers`, { query: { page, page_size: pageSize } }),

    /** 关注列表 */
    following: (username, page = 1, pageSize = 100) =>
      request(`/users/${encodeURIComponent(username)}/following`, { query: { page, page_size: pageSize } }),

    /** 分页拉取仓库，直到达到 limit */
    async repos(username, { limit = 100, pageSize = 100, orderBy = "last_updated_at" } = {}) {
      const out = []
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
    starredRepos: (username, page = 1, pageSize = 100) =>
      request(`/users/${encodeURIComponent(username)}/stared-repos`, { query: { page, page_size: pageSize } }),
  }
}
