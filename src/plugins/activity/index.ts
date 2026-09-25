/**
 * activity 插件 —— 一段时间的活跃概览与最近动过的仓库。
 *
 * 数据源：GET /users/{username}/activities
 *
 * 为什么不拿 commits[] 做时间线：实测 `commits[].detail` **只有 `path`**
 * （不是完整 commit 对象），`time` 是数字而非时间戳，语义未定 ——
 * 拿它排出来的「最近动态」顺序没有依据，所以只展示顶层计数与 `repos[]`。
 */

import type { Repo } from "../../api.ts"
import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const ROW_HEIGHT = 22
const ROW_GAP = 2
const PADDING = 8
const EMPTY_ROW = 20
const OTHER_COLOR = "#8b949e"

export interface ActivityRepoRow {
  name: string
  language: string
  color: string
  stars: string
  created: string
}

export interface ActivityData {
  repos: ActivityRepoRow[]
  commits: number
  pullRequests: number
  codeReviews: number
  issues: number
  height: number
}

interface ActivityOptions {
  limit: number
}

const activity: Plugin<ActivityData> = {
  name: "activity",

  inputs: {
    limit: {
      type: "number",
      default: 5,
      min: 0,
      max: 20,
      description: "展示的仓库数量，0 表示全部",
    },
  },

  height: data => data.height,

  async prepare({ api, config, utils, options }): Promise<ActivityData> {
    const { limit } = options as ActivityOptions
    const data = (await api.activities(config.username)) ?? {}

    const entries = Array.isArray(data.repos) ? data.repos : []
    // repos[] 未按时间排序，按 create_at 倒序取最近的一批
    const ordered = [...entries].sort((a, b) =>
      new Date(b.create_at ?? 0).getTime() - new Date(a.create_at ?? 0).getTime())
    const shown = limit > 0 ? ordered.slice(0, limit) : ordered

    const rows: ActivityRepoRow[] = shown.map(entry => {
      // ActivityRepoDetail 只剩索引签名（Omit 遇到索引签名会退化），
      // 取不到具名字段的类型，因此这里按 Partial<Repo> 读
      const repo = (entry?.detail ?? {}) as Partial<Repo>
      return {
        name: repo.name ?? "",
        language: repo.languages?.language ?? "",
        color: utils.safeColor(repo.languages?.color, OTHER_COLOR),
        stars: utils.formatNumber(repo.star_count ?? 0),
        created: utils.formatDate(entry?.create_at),
      }
    })

    const body = rows.length ? rows.length * (ROW_HEIGHT + ROW_GAP) : EMPTY_ROW
    return {
      repos: rows,
      commits: Number(data.commit_count) || 0,
      pullRequests: Number(data.pull_request_count) || 0,
      codeReviews: Number(data.code_review_count) || 0,
      issues: Number(data.issues_count) || 0,
      height: PADDING * 2 + TITLE_HEIGHT + body,
    }
  },
}

export default activity
