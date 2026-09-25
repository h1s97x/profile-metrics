/**
 * repositories 插件 —— 最近更新的仓库列表。
 *
 * 数据源：GET /users/{username}/repos
 *
 * 与 `pinned` / `stars` 的区别：那两个是「用户挑出来的」，
 * 这个按更新时间（或 Star 数）展现用户实际在维护什么，
 * 回答的是「我最近在做什么」。
 */

import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const ROW_HEIGHT = 22
const ROW_GAP = 2
const PADDING = 8
const EMPTY_ROW = 20
const SCAN_LIMIT = 100
const OTHER_COLOR = "#8b949e"

export interface RepositoryRow {
  name: string
  language: string
  color: string
  stars: string
  forks: string
  updated: string
}

export interface RepositoriesData {
  repos: RepositoryRow[]
  total: number
  height: number
}

interface RepositoriesOptions {
  limit: number
  sort: string
}

const repositories: Plugin<RepositoriesData> = {
  name: "repositories",

  inputs: {
    limit: {
      type: "number",
      default: 5,
      min: 0,
      max: 20,
      description: "展示的仓库数量，0 表示全部",
    },
    sort: {
      type: "string",
      default: "recent",
      values: ["recent", "stars"],
      description: "排序方式",
    },
  },

  height: data => data.height,

  async prepare({ api, config, utils, options }): Promise<RepositoriesData> {
    const { limit, sort } = options as RepositoriesOptions
    const repos = (await api.repos(config.username, { limit: SCAN_LIMIT })) ?? []

    // 接口已按 last_updated_at 倒序返回，recent 时保持原序，不再二次排序
    const ordered = sort === "stars"
      ? [...repos].sort((a, b) => (b.star_count ?? 0) - (a.star_count ?? 0))
      : repos
    const shown = limit > 0 ? ordered.slice(0, limit) : ordered

    const rows: RepositoryRow[] = shown.map(repo => ({
      name: repo.name,
      language: repo.languages?.language ?? "",
      // 颜色会插进 style 属性，必须过白名单
      color: utils.safeColor(repo.languages?.color, OTHER_COLOR),
      stars: utils.formatNumber(repo.star_count ?? 0),
      forks: utils.formatNumber(repo.fork_count ?? 0),
      updated: utils.formatDate(repo.last_updated_at ?? repo.updated_at),
    }))

    const body = rows.length ? rows.length * (ROW_HEIGHT + ROW_GAP) : EMPTY_ROW
    return {
      repos: rows,
      total: repos.length,
      height: PADDING * 2 + TITLE_HEIGHT + body,
    }
  },
}

export default repositories
