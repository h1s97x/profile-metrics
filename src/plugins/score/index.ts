/**
 * score 插件 —— 活跃分的月度分布。
 *
 * 数据源：GET /users/{username}/calendar（与 calendar 插件同源）
 *
 * 热力图看的是「哪一天活跃」，看不出「这个月比上个月多还是少」。
 * 本插件把同一份数据按月聚合，用 12 根柱子给出趋势。
 *
 * 口径：
 * - 用 `score`（平台活跃分，浮点）而非 commit 数 —— 活跃分把 PR / CR / Issue 也算进去
 * - 取**最近 12 个自然月**（跨年），缺失月份补 0
 * - 柱高按「占最高月的比例」，不是占总量的比例：
 *   否则一年里只有两个月活跃时，所有柱子都矮到看不出差别
 */

import { recentCalendar, summarizeCalendar } from "../shared.ts"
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
    const summary = summarizeCalendar(raw, { months })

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
      height: PADDING * 2 + TITLE_HEIGHT + BODY_HEIGHT,
    }
  },
}

export default score
