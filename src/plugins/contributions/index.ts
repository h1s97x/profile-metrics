/**
 * contributions 插件 —— 把一年的活跃拆成提交 / PR / Code Review / Issue 四类计数。
 *
 * 数据源：CNB `GET /users/{username}/calendar`（与 calendar 插件同源，不引入新接口）；
 * GitHub 侧日历只有每日总数，分类数据改用适配器提供的区间总计（contributionsCollection）。
 *
 * 为什么单独做一个插件：calendar 只画了热力图，接口每天返回的
 * commit_count / valid_pr_count / valid_cr_count / issues_count / score 五项
 * 没有被单独统计，而「今年提了多少 PR、做了多少次 Code Review」是最常被问的。
 *
 * 实测要点：
 * - 接口同时给 `pr_count` 与 `valid_pr_count`，前者含未通过校验的 PR。
 *   这里统一取 `valid_*`，与平台活跃分的口径一致。
 * - `score` 是浮点（每天 0.1 起），累计后必须取整才能展示；
 *   因此占比用的是原始值，展示值另算。
 * - 不传 `year` 时接口返回哪一年没有保证（文档未定义），
 *   所以拿到数据后还要按 key 的年份前缀再过滤一次，不能只靠请求参数。
 * - GitHub 没有活跃分口径：选了 score 会被忽略并告警，而不是显示成 0。
 */

import type { Calendar, CalendarEntry, ContributionTotals } from "../../api.ts"
import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const ROW_HEIGHT = 24
const ROW_GAP = 2
const PADDING = 8

interface MetricSpec {
  label: string
  field: string
  color: string
  /** 浮点累计，展示前需取整 */
  float?: boolean
}

/** 可统计的项。顺序即默认值里的展示顺序 */
const METRICS: Record<string, MetricSpec> = {
  commits: { label: "Commits", field: "commit_count", color: "#4c6ef5" },
  pull_requests: { label: "Pull requests", field: "valid_pr_count", color: "#2f9e44" },
  code_reviews: { label: "Code reviews", field: "valid_cr_count", color: "#f08c00" },
  issues: { label: "Issues", field: "issues_count", color: "#e8590c" },
  score: { label: "Activity score", field: "score", color: "#7048e8", float: true },
}

const DEFAULT_ITEMS = ["commits", "pull_requests", "code_reviews", "issues"]

export interface ContributionRow {
  key: string
  label: string
  /** 展示值：score 已取整，其余为原始计数 */
  value: number
  display: string
  /** 占各项数值之和的比例（分母为原始值，含浮点分） */
  percent: number
  color: string
}

export interface ContributionsData {
  items: ContributionRow[]
  year: number
  activeDays: number
  height: number
}

interface ContributionsOptions {
  year: number
  items: string[]
}

const contributions: Plugin<ContributionsData> = {
  name: "contributions",

  inputs: {
    year: {
      type: "number",
      // 下限是 0 而非 1970：0 表示「当前年份」，是默认值，会被 validate 一起校验
      default: 0,
      min: 0,
      max: 9999,
      description: "统计年份，0 表示当前年份",
    },
    items: {
      type: "array",
      default: DEFAULT_ITEMS,
      values: Object.keys(METRICS),
      description: "展示的统计项，顺序即展示顺序（GitHub 上 score 无口径，会被忽略）",
    },
  },

  height: data => data.height,

  async prepare({ api, config, utils, options }): Promise<ContributionsData> {
    const { year, items } = options as ContributionsOptions
    const current = new Date().getUTCFullYear()
    const target = year > 0 ? year : current

    // 请求带上年份以减小返回体积，但不依赖它 —— 下面按 key 再过滤一次
    const raw: Calendar = (await api.calendar(config.username, year > 0 ? year : undefined)) ?? {}

    const inYear = (rawKey: string): boolean => {
      const key = String(rawKey).replace(/\D/g, "")
      return key.length === 8 && key.startsWith(String(target))
    }

    // 活跃天数与所选 items 无关：口径是「任意字段非 0」，与 calendar 插件一致。
    // 否则用户只勾 score 时，活跃天数会随勾选项变化。
    let activeDays = 0
    for (const [rawKey, entry] of Object.entries(raw)) {
      if (!inYear(rawKey)) continue
      const record = (entry ?? {}) as CalendarEntry
      const daily = Object.values(record).reduce<number>((acc, n) => acc + (Number(n) || 0), 0)
      if (daily > 0) activeDays++
    }

    // GitHub 的日历没有分类计数，分类数据只有区间总计 —— 数据源声明了该能力就优先用它
    const totals = api.capabilities?.contributionTotals && api.contributions
      ? await api.contributions(config.username, target)
      : undefined

    const picked: Array<{ name: string; metric: MetricSpec; raw: number }> = []

    if (totals) {
      for (const name of items) {
        const metric = METRICS[name]
        if (!metric) continue
        if (!(name in totals)) {
          console.warn(`[profile-metrics] 当前数据源没有 ${name} 口径，contributions 已忽略该项`)
          continue
        }
        picked.push({ name, metric, raw: Number(totals[name as keyof ContributionTotals]) || 0 })
      }
    } else {
      const sums: Record<string, number> = {}
      for (const [rawKey, entry] of Object.entries(raw)) {
        if (!inYear(rawKey)) continue
        const record = (entry ?? {}) as CalendarEntry
        for (const name of items) {
          const metric = METRICS[name]
          if (!metric) continue
          sums[name] = (sums[name] ?? 0) + (Number(record[metric.field]) || 0)
        }
      }
      for (const name of items) {
        const metric = METRICS[name]
        if (!metric) continue
        picked.push({ name, metric, raw: sums[name] ?? 0 })
      }
    }

    const sum = picked.reduce((acc, item) => acc + item.raw, 0)
    const rows: ContributionRow[] = picked.map(({ name, metric, raw: rawValue }) => {
      const value = metric.float ? Math.round(rawValue) : rawValue
      return {
        key: name,
        label: metric.label,
        value,
        display: utils.formatNumber(value),
        percent: sum > 0 ? (rawValue / sum) * 100 : 0,
        color: metric.color,
      }
    })

    return {
      items: rows,
      year: target,
      activeDays,
      height: PADDING * 2 + TITLE_HEIGHT + rows.length * (ROW_HEIGHT + ROW_GAP),
    }
  },
}

export default contributions
