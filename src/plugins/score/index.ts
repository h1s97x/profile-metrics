/**
 * score 插件 —— 活跃量的月度分布。
 *
 * 数据源：GET /users/{username}/calendar（与 calendar 插件同源）
 *
 * 热力图看的是「哪一天活跃」，看不出「这个月比上个月多还是少」。
 * 本插件把同一份数据按月聚合，用 12 根柱子给出趋势。
 *
 * 口径：
 * - 活跃量按数据源能力选：CNB 用 `score`（平台活跃分，浮点，把 PR / CR / Issue 也算进去），
 *   GitHub 没有活跃分，改用每日总贡献数（适配器写进 `commit_count`）
 * - 取**最近 12 个自然月**（跨年），缺失月份补 0
 * - 柱高按「占最高月的比例」，不是占总量的比例：
 *   否则一年里只有两个月活跃时，所有柱子都矮到看不出差别
 *
 * 标题与单位随口径走：CNB 是 Activity score / total，GitHub 是 Contributions / contributions。
 */

import { calendarWeight, recentCalendar, summarizeCalendar } from "../shared.ts"
import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const PADDING = 8
const BODY_HEIGHT = 80

export interface ScoreMonth {
  label: string
  value: number
  /** 占最高月的比例，用于柱高 */
  percent: number
}

export interface ScoreData {
  total: string
  average: string
  peak: string
  months: ScoreMonth[]
  /** 区块标题（Activity score / Contributions） */
  title: string
  /** 计数单位（total / contributions） */
  unit: string
  /** 终端模板里的命令名（score / contributions） */
  command: string
  height: number
}

interface ScoreOptions {
  months: number
}

const score: Plugin<ScoreData> = {
  name: "score",

  inputs: {
    months: {
      type: "number",
      default: 12,
      min: 1,
      max: 12,
      description: "展示的月份数（最近 N 个自然月）",
    },
  },

  height: data => data.height,

  async prepare({ api, config, utils, options }): Promise<ScoreData> {
    const { months } = options as ScoreOptions
    const raw = await recentCalendar(year => api.calendar(config.username, year))
    const weight = calendarWeight(api)
    const summary = summarizeCalendar(raw, { months, weight })
    // 口径是提交/贡献数时，标题与单位跟着改（GitHub 适配器即此口径）
    const byCommits = weight === "commits"

    const peakMonth = Math.max(...summary.months.map(month => month.score), 0)
    const rows: ScoreMonth[] = summary.months.map(month => ({
      label: month.label,
      value: month.score,
      percent: peakMonth > 0 ? (month.score / peakMonth) * 100 : 0,
    }))

    return {
      total: utils.formatNumber(Math.round(summary.totalScore)),
      average: summary.average.toFixed(1),
      peak: utils.formatNumber(Math.round(summary.peak)),
      months: rows,
      title: byCommits ? "Contributions" : "Activity score",
      unit: byCommits ? "contributions" : "total",
      command: byCommits ? "contributions" : "score",
      height: PADDING * 2 + TITLE_HEIGHT + BODY_HEIGHT,
    }
  },
}

export default score
