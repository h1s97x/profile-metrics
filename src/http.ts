/**
 * 请求层共用件：按「请求键」复用请求 + 统计逻辑调用次数。
 *
 * CNB 与 GitHub 两个数据源只在三件事上不同：服务地址、请求头、报错前缀。
 * 缓存与统计完全一致 —— 抽到这里，避免两份实现各自漂移
 * （此前 cnb-metrics 的 api.ts 里缓存与统计是写死的，GitHub 适配器若照抄一遍，
 * 就会出现「CNB 侧缓存命中、GitHub 侧重复请求」这类不对称）。
 */

/** 单次请求的可选项。headers 参与缓存键：同一 URL 换 Accept 就是另一个请求 */
export interface ApiRequestOptions {
  query?: Record<string, string | number | boolean | null | undefined>
  headers?: Record<string, string>
}

/** 单个接口的调用次数：calls 为逻辑调用，fetches 为真实网络请求 */
export interface ApiUsageEntry {
  pathname: string
  calls: number
  fetches: number
}

export interface Cache {
  /**
   * 跑一次请求：命中缓存则复用同一个 Promise。
   * @param pathname 统计用的接口名（GraphQL 用 `/graphql <操作名>`）
   * @param key      缓存键（URL + 影响响应的请求头）
   */
  run(pathname: string, key: string, fetcher: () => Promise<any>): Promise<any>
  usage(): ApiUsageEntry[]
}

/**
 * 请求级缓存。
 *
 * 只在本次运行内有效 —— 渲染是一次性的，没有跨运行缓存的意义。
 * 多个插件常打到同一个接口：calendar / contributions / habits / score / streaks
 * 全是同一份日历，repositories 与 stacks 全是同一份仓库列表。
 * 卡片拆得越碎，重复越多，缓存越值钱。
 */
export function createCache(): Cache {
  const cache = new Map<string, Promise<any>>()
  const stats = new Map<string, ApiUsageEntry>()

  return {
    async run(pathname, key, fetcher) {
      const entry = stats.get(pathname) ?? { pathname, calls: 0, fetches: 0 }
      entry.calls += 1

      let pending = cache.get(key)
      if (!pending) {
        entry.fetches += 1
        // 失败不入缓存：否则一次超时会让后续所有调用方拿到同一个错误对象
        pending = fetcher().catch(error => {
          cache.delete(key)
          throw error
        })
        cache.set(key, pending)
      }

      stats.set(pathname, entry)
      return pending
    },

    usage: () => [...stats.values()].sort((a, b) => b.calls - a.calls || a.pathname.localeCompare(b.pathname)),
  }
}

export interface JsonRequesterOptions {
  endpoint: string
  /** 每次请求都带上的请求头（鉴权等） */
  headers?: Record<string, string>
  timeout?: number
  /** 报错信息里的数据源名字，如 "CNB API" / "GitHub API" */
  label?: string
  /** 传入则与 GraphQL 共用同一份缓存与统计 */
  cache?: Cache
}

export interface JsonRequester {
  request(pathname: string, options?: ApiRequestOptions): Promise<any>
  usage(): ApiUsageEntry[]
}

/** REST/JSON 客户端：拼 URL、发请求、报错、缓存、统计 */
export function createJsonRequester({
  endpoint,
  headers = {},
  timeout = 15000,
  label = "API",
  cache = createCache(),
}: JsonRequesterOptions): JsonRequester {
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

  const keyOf = (pathname: string, options: ApiRequestOptions): string => {
    const url = buildUrl(pathname, options.query).toString()
    const extra = options.headers && Object.keys(options.headers).length
      ? ` ${JSON.stringify(options.headers)}`
      : ""
    return `${url}${extra}`
  }

  async function fetchJson(pathname: string, options: ApiRequestOptions): Promise<any> {
    const response = await fetch(buildUrl(pathname, options.query), {
      headers: {
        Accept: "application/json",
        ...headers,
        ...(options.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeout),
    })

    if (!response.ok) {
      const body = await response.text().catch(() => "")
      throw new Error(`${label} ${response.status} ${response.statusText} — ${pathname} ${body.slice(0, 200)}`)
    }
    if (response.status === 204) return null
    return response.json()
  }

  return {
    request: (pathname, options = {}) =>
      cache.run(pathname, keyOf(pathname, options), () => fetchJson(pathname, options)),
    usage: () => cache.usage(),
  }
}
