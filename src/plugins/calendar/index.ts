/**
 * calendar 插件 —— 活跃度热力图。
 *
 * 数据来源：CNB `GET /users/{username}/calendar`；GitHub 适配器把 GraphQL
 * `contributionCalendar` 归一成同一结构。
 * CNB 返回 { "YYYYMMDD": { commit_count, pr_count, issues_count, score,
 *                      valid_cr_count, valid_pr_count } }
 *
 * 三个实测要点（与上游 GitHub 的贡献日历差异较大）：
 * 1. key 是 YYYYMMDD，无连字符
 * 2. 只包含有活动的日期，缺失日期需自行补零，否则热力图全是洞
 * 3. 支持 year 参数，但无数据的年份返回空对象 —— 不能假设返回整年
 *
 * GitHub 侧只有每日总贡献数（写进 commit_count），因此 pr / issues / score
 * 三种按天口径不存在：prepare 会降级为 all 并告警，标题也改成 contributions。
 */

import type { Calendar, CalendarEntry } from "../../api.ts"
import { DESIGN_WIDTH, scaleFor } from "../../layout.ts"
import type { Plugin } from "../../types.ts"

// 布局常量：与 partial 内联样式一一对应，改动需同步
const PADDING = 8          // 插件内边距（上下）
const GAP_PX = 2           // 格子间距（输出像素）
const CELL_MIN_PX = 4.5    // 格子最小边长（输出像素）
const CELL_MAX_PX = 14     // 格子最大边长（输出像素）
const WEEKDAY_WIDTH = 24   // 左侧星期标签占位（设计单位）
const TITLE_HEIGHT = 24    // 顶部区块标题行（与其它插件一致）
const MONTH_HEIGHT = 14    // 月份标签行
const LEGEND_HEIGHT = 16   // 底部 Less/More 图例行
const MAX_WEEKS = 53       // 一整年
// renderer 的外层内边距，插件可用宽度需扣掉它
const CANVAS_PADDING = 16

const WEEKDAYS = ["", "Mon", "", "Wed", "", "Fri", ""]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** 各指标取值方式 + 标题里用的词。all 为各类活跃之和 */
interface MetricSpec {
  pick: (day: CalendarEntry) => number
  label: string
}

/** CNB：日历每天带全部分类计数 */
const CNB_METRICS: Record<string, MetricSpec> = {
  commits: { pick: d => d.commit_count ?? 0, label: "commits" },
  pr: { pick: d => d.pr_count ?? 0, label: "PRs" },
  issues: { pick: d => d.issues_count ?? 0, label: "issues" },
  score: { pick: d => d.score ?? 0, label: "score" },
  all: {
    pick: d => (d.commit_count ?? 0) + (d.pr_count ?? 0) + (d.issues_count ?? 0)
      + (d.valid_pr_count ?? 0) + (d.valid_cr_count ?? 0),
    // all 在上游叫 contributions
    label: "contributions",
  },
}

/**
 * GitHub：贡献日历每天只有「总贡献数」（适配器写进 commit_count），
 * 没有按天的 PR / Issue / 活跃分口径 —— 那三项在 prepare 里降级为 all 并告警。
 */
const GITHUB_METRICS: Record<string, MetricSpec> = {
  commits: { pick: d => d.commit_count ?? 0, label: "contributions" },
  all: { pick: d => d.commit_count ?? 0, label: "contributions" },
}

/** 参数可选值：两个平台的并集（GitHub 上不可用的口径在 prepare 里降级） */
const METRIC_VALUES = Object.keys(CNB_METRICS)

// 5 级色阶，与 GitHub 贡献图观感一致
const LEVELS = [0, 1, 3, 6, 11]

export interface CalendarCell {
  key: string
  date: Date
  value: number
  future: boolean
  month: number
  day: number
  level?: number
}

export type CalendarGrid = CalendarCell[][]

export interface MonthLabel {
  column: number
  text: string
}

export interface CalendarData {
  grid: CalendarGrid
  cell: number
  gap: number
  columns: number
  weekdays: string[]
  months: MonthLabel[]
  todayKey: string
  total: number
  activeDays: number
  metric: string
  metricLabel: string
  gridHeight: number
  height: number
}

interface CalendarOptions {
  limit: number
  metric: string
}

/** "YYYY-MM-DD" 或 "YYYYMMDD" 一律归一为 YYYYMMDD，容错接口格式差异 */
const normalizeKey = (key: string): string => String(key).replace(/\D/g, "")

/** 取 UTC 日期的 YYYYMMDD，与接口 key 口径一致 */
function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10).replace(/-/g, "")
}

/**
 * 生成连续日期网格。
 * 以包含今天的那周为最后一列，向前推 columns 列；每列从周日开始。
 * 超出今天的格子标记为 future，不渲染。
 */
function buildGrid(
  calendar: Calendar,
  columns: number,
  today: Date,
  pick: (day: CalendarEntry) => number,
) {
  const lastDay = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()))
  // 回退到本周周日
  const end = new Date(lastDay)
  end.setUTCDate(end.getUTCDate() - end.getUTCDay())

  const start = new Date(end)
  start.setUTCDate(start.getUTCDate() - (columns - 1) * 7)

  const todayKey = dateKey(lastDay)
  const columnsOut: CalendarGrid = []

  for (let col = 0; col < columns; col++) {
    const cells: CalendarCell[] = []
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

/** 月份标签：首列标注起始月，之后每逢跨月标注一次（对齐上游 GitHub 风格） */
function monthLabels(grid: CalendarGrid): MonthLabel[] {
  const labels: MonthLabel[] = []
  let previous = grid[0]?.[0]?.month
  for (const [index, cells] of grid.entries()) {
    const month = cells[0].month
    if (index === 0 || month !== previous) {
      labels.push({ column: index, text: MONTHS[month] })
      previous = month
    }
  }
  return labels
}

const level = (value: number): number => {
  for (let i = LEVELS.length - 1; i >= 0; i--) {
    if (value >= LEVELS[i]) return i
  }
  return 0
}

const calendar: Plugin<CalendarData> = {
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
      values: METRIC_VALUES,
      description: "热力图统计口径（GitHub 上 pr / issues / score 无按天数据，会降级为 all）",
    },
  },

  // 高度由布局结果决定，故在 prepare 中算好并回读
  height: data => data.height,

  async prepare({ api, config, options }): Promise<CalendarData> {
    const { limit, metric } = options as CalendarOptions
    const raw = (await api.calendar(config.username)) ?? {}

    // 归一 key，兼容接口格式差异
    const data: Calendar = {}
    for (const [key, value] of Object.entries(raw)) {
      data[normalizeKey(key)] = value
    }

    // 口径按平台选表；数据源若声明了能力，以声明为准（第三方适配器可只给部分口径）
    const metrics = config.platform === "github" ? GITHUB_METRICS : CNB_METRICS
    const supported = api.capabilities?.dailyMetrics
    let resolved = metric
    let spec = metrics[metric]
    if (!spec || (supported && !supported.includes(metric))) {
      console.warn(`[profile-metrics] 当前数据源没有按天的 ${metric} 口径，calendar 已降级为 all（总贡献数）`)
      resolved = "all"
      spec = metrics.all
    }

    // 布局：列数按**输出像素**决定 —— 内容整体等比缩放，只看设计宽度的话
    // 加宽卡片也排不出更多周。格子边长与间距再换算回设计坐标系交给片段。
    const scale = scaleFor(config.width)
    const usable = (DESIGN_WIDTH - CANVAS_PADDING * 2 - PADDING * 2 - WEEKDAY_WIDTH) * scale
    const fitColumns = Math.max(1, Math.floor(usable / (CELL_MIN_PX + GAP_PX)))
    const columns = limit > 0
      ? Math.min(limit, fitColumns)
      : Math.min(MAX_WEEKS, fitColumns)
    const pitch = usable / columns
    const cell = Math.max(CELL_MIN_PX, Math.min(CELL_MAX_PX, pitch - GAP_PX)) / scale
    const gap = GAP_PX / scale

    const today = new Date()
    const { grid, todayKey } = buildGrid(data, columns, today, spec.pick)

    // 按选定指标重新取值（buildGrid 先建结构，这里统一补值与色阶）
    const flat: CalendarCell[] = []
    for (const cells of grid) {
      for (const item of cells) {
        if (item.future) continue
        item.value = spec.pick(data[item.key] ?? {})
        item.level = level(item.value)
        flat.push(item)
      }
    }

    const total = flat.reduce((sum, item) => sum + item.value, 0)
    const activeDays = flat.filter(item => item.value > 0).length
    const gridHeight = 7 * cell + 6 * gap

    return {
      grid,
      cell,
      gap,
      columns,
      weekdays: WEEKDAYS,
      months: monthLabels(grid),
      todayKey,
      total,
      activeDays,
      metric: resolved,
      metricLabel: spec.label,
      gridHeight,
      height: PADDING * 2 + TITLE_HEIGHT + MONTH_HEIGHT + gridHeight + LEGEND_HEIGHT,
    }
  },
}

export default calendar
