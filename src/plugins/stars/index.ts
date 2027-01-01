/**
 * stars 插件 —— 我 Star 的仓库。
 *
 * 数据源：GET /users/{username}/stared-repos（第 1 页）
 *
 * 实测要点：
 * - 与 /repos、/pinned-repos 同构，额外带 stared / star_time / access
 * - `path` 的 owner 通常是**别人**（access 为 "Unknown"），因此展示用 path 而非 name，
 *   否则满屏同名仓库看不出归属 —— 这也是 mock 里刻意把 owner 设成 upstream-N 的原因
 * - sort 默认是 recent：按 star_time 倒序，但接口不保证该字段存在，
 *   缺字段时退化为保持接口原有顺序（通常是最近 star 在前）
 *
 * 行结构与 repositories / activity / pinned 共用 `plugins/repo-row.ts`。
 */

import { enrichRepos, repoRow, rowsHeight } from "../repo-row.ts"
import type { Repo } from "../../api.ts"
import type { Plugin, RepoRow } from "../../types.ts"

export interface StarsData {
  repos: RepoRow[]
  total: number
  shown: number
  description: boolean
  height: number
}

interface StarsOptions {
  limit: number
  sort: string
  description: boolean
}

const asList = (value: unknown): Repo[] => (Array.isArray(value) ? value as Repo[] : [])

const stars: Plugin<StarsData> = {
  name: "stars",

  inputs: {
    limit: {
      type: "number",
      default: 5,
      min: 0,
      max: 50,
      description: "展示的仓库数，0 表示不展示列表",
    },
    sort: {
      type: "string",
      default: "recent",
      values: ["recent", "stars"],
      description: "排序方式：recent 按 Star 时间倒序，stars 按 Star 数倒序",
    },
    description: {
      type: "boolean",
      default: true,
      description: "是否显示仓库描述（关闭后行高更小）",
    },
  },

  height: data => data.height,

  async prepare({ api, config, utils, options }): Promise<StarsData> {
    const { limit, sort, description } = options as StarsOptions
    const repos = asList(await api.starredRepos(config.username))

    const sorted = [...repos]
    if (sort === "stars") {
      sorted.sort((a, b) => (b.star_count ?? 0) - (a.star_count ?? 0))
    } else {
      // star_time 可能缺失，缺失的一律排在最后，其余按时间倒序
      sorted.sort((a, b) => (b.star_time ?? "").localeCompare(a.star_time ?? ""))
    }

    const visible = limit > 0 ? sorted.slice(0, limit) : []
    const enriched = await enrichRepos(api, visible)
    const rows = enriched.map(repo => repoRow(repo, utils, {
      label: repo.path || repo.name || "",
      dateLabel: "starred",
      date: utils.formatDate(repo.star_time),
      showDescription: description,
    }))

    return {
      repos: rows,
      total: repos.length,
      shown: rows.length,
      description,
      height: rowsHeight(rows),
    }
  },
}

export default stars
