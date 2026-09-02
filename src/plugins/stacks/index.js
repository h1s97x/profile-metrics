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

const TITLE_HEIGHT = 24
const ROW_HEIGHT = 22
const ROW_GAP = 2
const PADDING = 8
const OTHER_COLOR = "#8b949e"
const SCAN_LIMIT = 300

// 次语言权重：用到但非主力，按半权重计入
const SECOND_WEIGHT = 0.5

export default {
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

  async prepare({ api, config, utils, options }) {
    const repos = (await api.repos(config.username, { limit: SCAN_LIMIT })) ?? []

    const weights = {}
    const colors = {}
    let total = 0

    const add = (name, color, weight) => {
      if (!name) return
      weights[name] = (weights[name] ?? 0) + weight
      total += weight
      if (color && !colors[name]) colors[name] = color
    }

    for (const repo of repos) {
      add(repo.languages?.language, repo.languages?.color, 1)
      if (options.include_second) {
        add(repo.second_languages?.language, repo.second_languages?.color, SECOND_WEIGHT)
      }
    }

    const sorted = Object.entries(weights)
      .map(([name, weight]) => ({ name, weight, color: colors[name] ?? OTHER_COLOR }))
      .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name))

    // 超出 limit 的合并为 Other，避免"显示 8 条但实际有 13 种"的误导
    let rows = sorted
    const rest = []
    if (options.limit > 0 && sorted.length > options.limit) {
      rows = sorted.slice(0, options.limit)
      rest.push(...sorted.slice(options.limit))
    }

    const restWeight = rest.reduce((sum, item) => sum + item.weight, 0)
    if (restWeight > 0) {
      rows = [...rows, { name: "Other", weight: restWeight, color: OTHER_COLOR }]
    }

    const rowsOut = rows.map(item => ({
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
      height: PADDING * 2 + TITLE_HEIGHT + rowsOut.length * (ROW_HEIGHT + ROW_GAP),
    }
  },
}
