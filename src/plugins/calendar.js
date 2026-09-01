/**
 * calendar 插件 —— 活跃度热力图。
 *
 * 数据来源：GET /users/{username}/calendar
 * 返回 { "YYYYMMDD": { commit_count, pr_count, issues_count, score,
 *                      valid_cr_count, valid_pr_count } }
 *
 * 三个实测要点（与上游 GitHub 的贡献日历差异较大）：
 * 1. key 是 YYYYMMDD，无连字符
 * 2. 只包含有活动的日期，缺失日期需自行补零，否则热力图全是洞
 * 3. 支持 year 参数，但无数据的年份返回空对象 —— 不能假设返回整年
 */

// 布局常量：与 partial 内联样式一一对应，改动需同步
const PADDING = 8          // 插件内边距（上下）
const GAP = 1              // 格子间距
const CELL_MIN = 5         // 格子最小边长
const CELL_MAX = 12        // 格子最大边长
const WEEKDAY_WIDTH = 24   // 左侧星期标签占位
const MONTH_HEIGHT = 12    // 顶部月份标签行
const LEGEND_HEIGHT = 14   // 底部图例行
const MAX_WEEKS = 53       // 一整年
// renderer 的外层内边距，插件可用宽度需扣掉它
const CANVAS_PADDING = 16

const WEEKDAYS = ["", "Mon", "", "Wed", "", "Fri", ""]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** 各指标取值方式。all 为各类活跃之和 */
const METRICS = {
  commits: d => d.commit_count ?? 0,
  pr: d => d.pr_count ?? 0,
  issues: d => d.issues_count ?? 0,
  score: d => d.score ?? 0,
  all: d => (d.commit_count ?? 0) + (d.pr_count ?? 0) + (d.issues_count ?? 0)
    + (d.valid_pr_count ?? 0) + (d.valid_cr_count ?? 0),
}

// 5 级色阶，与 GitHub 贡献图观感一致
const LEVELS = [0, 1, 3, 6, 11]

/** "YYYY-MM-DD" 或 "YYYYMMDD" 一律归一为 YYYYMMDD，容错接口格式差异 */
const normalizeKey = key => String(key).replace(/\D/g, "")

/** 取 UTC 日期的 YYYYMMDD，与接口 key 口径一致 */
function dateKey(date) {
  return date.toISOString().slice(0, 10).replace(/-/g, "")
}

/**
 * 生成连续日期网格。
 * 以包含今天的那周为最后一列，向前推 columns 列；每列从周日开始。
 * 超出今天的格子标记为 future，不渲染。
 */
function buildGrid(calendar, columns, today) {
  const pick = METRICS.commits
  const lastDay = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()))
  // 回退到本周周日
  const end = new Date(lastDay)
  end.setUTCDate(end.getUTCDate() - end.getUTCDay())

  const start = new Date(end)
  start.setUTCDate(start.getUTCDate() - (columns - 1) * 7)

  const todayKey = dateKey(lastDay)
  const columnsOut = []

  for (let col = 0; col < columns; col++) {
    const cells = []
    for (let row = 0; row < 7; row++) {
      const date = new Date(start)
      date.setUTCDate(start.getUTCDate() + col * 7 + row)
      const key = dateKey(date)
      const future = date > lastDay
      cells.push({
        key,
        date,
        value: future ? 0 : pick(calendar[key] ?? {}),
        future,
        month: date.getUTCMonth(),
        day: date.getUTCDate(),
      })
    }
    columnsOut.push(cells)
  }

  return { grid: columnsOut, todayKey, startDate: start, endDate: lastDay }
}

/** 月份标签：仅在跨月且非首列时标注，避免标签重叠 */
function monthLabels(grid) {
  const labels = []
  let previous = grid[0]?.[0]?.month
  for (const [index, cells] of grid.entries()) {
    const month = cells[0].month
    if (index > 0 && month !== previous) {
      labels.push({ column: index, text: MONTHS[month] })
      previous = month
    }
  }
  return labels
}

const level = value => {
  for (let i = LEVELS.length - 1; i >= 0; i--) {
    if (value >= LEVELS[i]) return i
  }
  return 0
}

export default {
  name: "calendar",

  inputs: {
    limit: {
      type: "number",
      default: 0,
      min: 0,
      max: MAX_WEEKS,
      description: "显示的周数，0 表示按可用宽度自动填满（最多一整年）",
    },
    metric: {
      type: "string",
      default: "commits",
      values: Object.keys(METRICS),
      description: "热力图统计口径",
    },
  },

  // 高度由布局结果决定，故在 prepare 中算好并回读
  height: data => data.height,

  async prepare({ api, config, options }) {
    const raw = (await api.calendar(config.username)) ?? {}

    // 归一 key，兼容接口格式差异
    const calendar = {}
    for (const [key, value] of Object.entries(raw)) {
      calendar[normalizeKey(key)] = value
    }

    // 布局：格子边长在 [CELL_MIN, CELL_MAX] 内按可用宽度自适应
    const usable = config.width - CANVAS_PADDING * 2 - PADDING * 2 - WEEKDAY_WIDTH
    const fitColumns = Math.max(1, Math.floor(usable / (CELL_MIN + GAP)))
    const columns = options.limit > 0
      ? Math.min(options.limit, fitColumns)
      : Math.min(MAX_WEEKS, fitColumns)
    const columnWidth = Math.floor(usable / columns)
    const cell = Math.max(CELL_MIN, Math.min(CELL_MAX, columnWidth - GAP))

    const today = new Date()
    const { grid, todayKey } = buildGrid(calendar, columns, today)

    // 按选定指标重新取值（buildGrid 先按 commits 建结构）
    const pick = METRICS[options.metric]
    const flat = []
    for (const cells of grid) {
      for (const item of cells) {
        if (item.future) continue
        item.value = pick(calendar[item.key] ?? {})
        item.level = level(item.value)
        flat.push(item)
      }
    }

    const total = flat.reduce((sum, item) => sum + item.value, 0)
    const activeDays = flat.filter(item => item.value > 0).length
    const gridHeight = 7 * cell + 6 * GAP

    return {
      grid,
      cell,
      gap: GAP,
      columns,
      weekdays: WEEKDAYS,
      months: monthLabels(grid),
      todayKey,
      total,
      activeDays,
      metric: options.metric,
      gridHeight,
      height: PADDING * 2 + MONTH_HEIGHT + gridHeight + LEGEND_HEIGHT,
    }
  },
}
