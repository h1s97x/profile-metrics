/**
 * stacks 插件 —— 技术栈分布。
 *
 * 数据源：GET /users/{username}/repos
 *
 * 为什么不叫 languages：上游 lowlighter/metrics 的 languages 插件统计的是
 * **代码字节数占比**（GitHub 侧按仓库语言字节统计）。CNB 只提供主/次语言
 * 的名称与颜色，没有字节数，也拿不到 Linguist 类数据，因此无法复现该口径。
 * 本插件统计的是**仓库数分布**（主语言计 1，次语言计 0.5），
 * 回答的是"我主要在哪些技术栈上工作"，而非"我写了多少代码"。
 * 为避免与上游口径混淆，命名为 stacks 而非 languages。
 *
 * 实测要点：
 * - swagger 定义的 `language` 字段在返回中不存在，实际字段是 `languages` 对象
 *   `{ language, color }`；`second_languages` 同构
 * - 两者都可能为空字符串，需过滤
 * - CNB 直接返回官方语言色，无需额外维护色表
 * - `/repos` 返回的是「用户可见仓库」，数量会大于用户详情里的 public_repo_count
 */

import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const ROW_HEIGHT = 24
const ROW_GAP = 2
const PADDING = 8
/** 顶部整体占比条：8px 高（上游 languages 的 bar 就是 8px、rx 5），与明细行之间留 10px */
const BAR_HEIGHT = 8
const BAR_GAP = 10
const OTHER_COLOR = "#8b949e"
const SCAN_LIMIT = 300

// 次语言权重：用到但非主力，按半权重计入
const SECOND_WEIGHT = 0.5

export interface StackRow {
  name: string
  weight: number
  color: string
  count: number
  percent: number
}

export interface StacksData {
  stacks: StackRow[]
  total: number
  scanned: number
  height: number
}

interface StacksOptions {
  limit: number
  include_second: boolean
}

/** 排序 / 合并阶段的行：此时还没有算占比 */
interface WeightedRow {
  name: string
  weight: number
  color: string
}

const stacks: Plugin<StacksData> = {
  name: "stacks",

  inputs: {
    limit: {
      type: "number",
      default: 8,
      min: 0,
      max: 20,
      description: "展示的技术栈数量，0 表示全部（超出的合并为 Other）",
    },
    include_second: {
      type: "boolean",
      default: true,
      description: "是否按半权重计入次语言",
    },
  },

  height: data => data.height,

  async prepare({ api, config, utils, options }): Promise<StacksData> {
    const { limit, include_second: includeSecond } = options as StacksOptions
    const repos = (await api.repos(config.username, { limit: SCAN_LIMIT })) ?? []

    const weights: Record<string, number> = {}
    const colors: Record<string, string> = {}
    let total = 0

    const add = (name: string | undefined, color: string | undefined, weight: number): void => {
      if (!name) return
      weights[name] = (weights[name] ?? 0) + weight
      total += weight
      if (color && !colors[name]) colors[name] = color
    }

    for (const repo of repos) {
      add(repo.languages?.language, repo.languages?.color, 1)
      if (includeSecond) {
        add(repo.second_languages?.language, repo.second_languages?.color, SECOND_WEIGHT)
      }
    }

    const sorted: WeightedRow[] = Object.entries(weights)
      .map(([name, weight]) => ({ name, weight, color: colors[name] ?? OTHER_COLOR }))
      .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name))

    // 超出 limit 的合并为 Other，避免"显示 8 条但实际有 13 种"的误导
    let rows: WeightedRow[] = sorted
    const rest: WeightedRow[] = []
    if (limit > 0 && sorted.length > limit) {
      rows = sorted.slice(0, limit)
      rest.push(...sorted.slice(limit))
    }

    const restWeight = rest.reduce((sum, item) => sum + item.weight, 0)
    if (restWeight > 0) {
      rows = [...rows, { name: "Other", weight: restWeight, color: OTHER_COLOR }]
    }

    const rowsOut: StackRow[] = rows.map(item => ({
      ...item,
      // 颜色会插进 style 属性，必须过白名单
      color: utils.safeColor(item.color, OTHER_COLOR),
      count: item.weight,
      percent: total > 0 ? (item.weight / total) * 100 : 0,
    }))

    return {
      stacks: rowsOut,
      total: repos.length,
      scanned: repos.length,
      // 没有数据时不画占比条（上游 languages 也是 languages.length 为 0 就不出 bar）
      height: PADDING * 2 + TITLE_HEIGHT
        + (rowsOut.length ? BAR_HEIGHT + BAR_GAP : 0)
        + rowsOut.length * (ROW_HEIGHT + ROW_GAP),
    }
  },
}

export default stacks
