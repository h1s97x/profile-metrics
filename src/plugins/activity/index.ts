/**
 * activity 插件 —— 一段时间的活跃概览与最近动过的仓库。
 *
 * 数据源：GET /users/{username}/activities
 *
 * 为什么不拿 commits[] 做时间线：实测 `commits[].detail` **只有 `path`**
 * （不是完整 commit 对象），`time` 是数字而非时间戳，语义未定 ——
 * 拿它排出来的「最近动态」顺序没有依据，所以只展示顶层计数与 `repos[]`。
 *
 * 行结构与 repositories / stars / pinned 共用 `plugins/repo-row.ts`。
 */

import { enrichRepos, repoRow, rowsHeight } from "../repo-row.ts"
import type { Repo } from "../../api.ts"
import type { Plugin, RepoRow } from "../../types.ts"

export interface ActivityData {
  repos: RepoRow[]
  commits: number
  pullRequests: number
  codeReviews: number
  issues: number
  description: boolean
  height: number
}

interface ActivityOptions {
  limit: number
  description: boolean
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
    description: {
      type: "boolean",
      default: true,
      description: "是否显示仓库描述（关闭后行高更小）",
    },
  },

  height: data => data.height,

  async prepare({ api, config, utils, options }): Promise<ActivityData> {
    const { limit, description } = options as ActivityOptions
    const data = (await api.activities(config.username)) ?? {}

    const entries = Array.isArray(data.repos) ? data.repos : []
    // repos[] 未按时间排序，按 create_at 倒序取最近的一批
    const ordered = [...entries].sort((a, b) =>
      new Date(b.create_at ?? 0).getTime() - new Date(a.create_at ?? 0).getTime())
    const shown = limit > 0 ? ordered.slice(0, limit) : ordered

    // ActivityRepoDetail 只剩索引签名（Omit 遇到索引签名会退化），
    // 取不到具名字段的类型，因此这里按 Repo 读
    const details = shown.map(entry => (entry?.detail ?? {}) as Repo)
    const enriched = await enrichRepos(api, details)
    const rows = enriched.map((repo, index) => repoRow(repo, utils, {
      label: repo.name ?? "",
      dateLabel: "created",
      date: utils.formatDate(shown[index]?.create_at),
      showDescription: description,
    }))

    return {
      repos: rows,
      commits: Number(data.commit_count) || 0,
      pullRequests: Number(data.pull_request_count) || 0,
      codeReviews: Number(data.code_review_count) || 0,
      issues: Number(data.issues_count) || 0,
      description,
      height: rowsHeight(rows),
    }
  },
}

export default activity
