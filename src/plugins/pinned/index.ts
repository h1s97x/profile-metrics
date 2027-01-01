/**
 * pinned 插件 —— 置顶仓库。
 *
 * 数据源：GET /users/{username}/pinned-repos
 *
 * 实测要点：
 * - 与 /repos、/stared-repos 返回**同构**的仓库对象，
 *   额外带 pinned / pinned_time / stared / access
 * - 数量通常很少（实测某账号仅 1 个），故默认 limit 较小
 * - 描述可能很长（实测有 100+ 字的），渲染时按单行截断
 * - swagger 声明的 language 字段不存在，真实结构仍是 languages 对象
 *
 * 与另外三个仓库类插件的区别：这里的计数已经是**精确值**
 * （CNB 原生带 `open_issue_count` / `open_pull_request_count`，
 * GitHub 走 GraphQL 的 `issues(states: OPEN)` / `pullRequests(states: OPEN)`），
 * 因此不需要 `enrichRepos` 再补一次。
 *
 * 行结构与 repositories / stars / activity 共用 `plugins/repo-row.ts`。
 */

import { repoRow, rowsHeight } from "../repo-row.ts"
import type { Plugin, RepoRow } from "../../types.ts"

export interface PinnedData {
  repos: RepoRow[]
  total: number
  shown: number
  description: boolean
  height: number
}

interface PinnedOptions {
  limit: number
  description: boolean
}

const pinned: Plugin<PinnedData> = {
  name: "pinned",

  inputs: {
    limit: {
      type: "number",
      default: 3,
      min: 0,
      max: 20,
      description: "展示的置顶仓库数量，0 表示全部",
    },
    description: {
      type: "boolean",
      default: true,
      description: "是否显示仓库描述（关闭后行高更小）",
    },
  },

  height: data => data.height,

  async prepare({ api, config, utils, options }): Promise<PinnedData> {
    const { limit, description } = options as PinnedOptions
    const repos = (await api.pinnedRepos(config.username)) ?? []

    // 不做重排：置顶顺序是用户手动安排的，按 star 数重排会覆盖掉这个意图
    const visible = limit > 0 ? repos.slice(0, limit) : repos
    const rows = visible.map(repo => repoRow(repo, utils, {
      label: repo.name ?? "",
      dateLabel: "created",
      date: utils.formatDate(repo.created_at),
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

export default pinned
