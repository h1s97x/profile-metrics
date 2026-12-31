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
 */

import type { Plugin } from "../../types.ts"

const PADDING = 8
const TITLE_HEIGHT = 24
const ROW_GAP = 6
// 行高取决于是否显示描述，在 prepare 中定好后由 height(data) 回读
// 两行结构：14px 蓝色链接标题 + 可选 12px 描述 + 一行 16px 灰图标元数据
const ROW_HEIGHT_WITH_DESC = 56
const ROW_HEIGHT_NO_DESC = 38
const OTHER_COLOR = "#8b949e"
const EMPTY_HEIGHT = 24

export interface PinnedRow {
  name: string
  description: string
  language: string
  color: string
  license: string
  stars: string
  forks: string
  issues: number
}

export interface PinnedData {
  repos: PinnedRow[]
  total: number
  shown: number
  description: boolean
  rowHeight: number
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

    const rows: PinnedRow[] = visible.map(repo => ({
      name: repo.name ?? "",
      description: repo.description ?? "",
      language: repo.languages?.language ?? "",
      // 颜色会插进 style 属性，必须过白名单
      color: utils.safeColor(repo.languages?.color, OTHER_COLOR),
      license: repo.license ?? "",
      stars: utils.formatNumber(repo.star_count ?? 0),
      forks: utils.formatNumber(repo.fork_count ?? 0),
      issues: repo.open_issue_count ?? 0,
    }))

    const rowHeight = description ? ROW_HEIGHT_WITH_DESC : ROW_HEIGHT_NO_DESC
    const bodyHeight = rows.length
      ? rows.length * (rowHeight + ROW_GAP)
      : EMPTY_HEIGHT

    return {
      repos: rows,
      total: repos.length,
      shown: rows.length,
      description,
      rowHeight,
      height: PADDING * 2 + TITLE_HEIGHT + bodyHeight,
    }
  },
}

export default pinned
