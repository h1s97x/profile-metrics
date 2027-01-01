/**
 * repositories 插件 —— 最近更新的仓库列表。
 *
 * 数据源：GET /users/{username}/repos
 *
 * 与 `pinned` / `stars` 的区别：那两个是「用户挑出来的」，
 * 这个按更新时间（或 Star 数）展现用户实际在维护什么，
 * 回答的是「我最近在做什么」。
 *
 * 行结构与 stars / activity / pinned 共用 `plugins/repo-row.ts`，
 * 与上游 lowlighter/metrics 的 `.repository` 片段同一套版式。
 */

import { enrichRepos, repoRow, rowsHeight } from "../repo-row.ts"
import type { Plugin, RepoRow } from "../../types.ts"

const SCAN_LIMIT = 100

export interface RepositoriesData {
  repos: RepoRow[]
  total: number
  /** 是否渲染描述行（与插件参数同名，模板据此决定要不要留描述行位置） */
  description: boolean
  height: number
}

interface RepositoriesOptions {
  limit: number
  sort: string
  description: boolean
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
    description: {
      type: "boolean",
      default: true,
      description: "是否显示仓库描述（关闭后行高更小）",
    },
  },

  height: data => data.height,

  async prepare({ api, config, utils, options }): Promise<RepositoriesData> {
    const { limit, sort, description } = options as RepositoriesOptions
    const repos = (await api.repos(config.username, { limit: SCAN_LIMIT })) ?? []

    // 标题里的总数与 base 身份区同一个口径：取用户接口的仓库计数（public_repo_count 优先）。
    // 列表接口有扫描上限（SCAN_LIMIT），GitHub 侧还可能多带被禁用的仓库，列表长度不等于总数；
    // 用户接口失败或没给计数字段时退回列表长度
    let total = repos.length
    try {
      const user = await api.user(config.username)
      const counted = user?.public_repo_count ?? user?.repo_count
      if (typeof counted === "number" && counted > 0) total = counted
    } catch {
      // 用户接口失败不拖垮列表，沿用列表长度
    }

    // 接口已按 last_updated_at 倒序返回，recent 时保持原序，不再二次排序
    const ordered = sort === "stars"
      ? [...repos].sort((a, b) => (b.star_count ?? 0) - (a.star_count ?? 0))
      : repos
    const shown = limit > 0 ? ordered.slice(0, limit) : ordered

    // 只为要展示的这几行补精确计数（GitHub 侧），不为整份列表发请求
    const enriched = await enrichRepos(api, shown)
    const rows = enriched.map(repo => repoRow(repo, utils, {
      label: repo.name ?? "",
      dateLabel: "updated",
      date: utils.formatDate(repo.last_updated_at ?? repo.updated_at),
      showDescription: description,
    }))

    return {
      repos: rows,
      total,
      description,
      height: rowsHeight(rows),
    }
  },
}

export default repositories
