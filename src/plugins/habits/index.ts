/**
 * habits 插件 —— 活跃量在一周七天上的分布。
 *
 * 数据源：GET /users/{username}/calendar（与 calendar 插件同源）
 *
 * 上游的 habits 统计的是**提交时段**（几点提交），依赖 commit 的时间戳。
 * CNB 的 `/activities` 里 `commits[].time` 是数字且语义未定，
 * 拿它推时段没有依据，因此这里只做**星期分布** —— 这一项从日历就能算出来，口径可靠。
 *
 * 口径：按活跃量累计（不是活跃天数），这样「周三虽然只活跃过 2 天但每天都很猛」
 * 不会被淹没在天数里。活跃量按数据源能力选：CNB 用平台活跃分，GitHub 用每日总贡献数。
 */

import { calendarWeight, recentCalendar, summarizeCalendar } from "../shared.ts"
import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const PADDING = 8
const BODY_HEIGHT = 80

/** 展示顺序：周一在前。summarizeCalendar 的下标是 0 = 周日 */
const WEEKDAYS = [
  { label: "Mon", index: 1 },
  { label: "Tue", index: 2 },
  { label: "Wed", index: 3 },
  { label: "Thu", index: 4 },
  { label: "Fri", index: 5 },
  { label: "Sat", index: 6 },
  { label: "Sun", index: 0 },
]

export interface HabitDay {
  label: string
  value: number
  /** 占最高日的比例，用于柱高 */
  percent: number
}

export interface HabitsData {
  days: HabitDay[]
  best: string
  total: string
  height: number
}

const habits: Plugin<HabitsData> = {
  name: "habits",

  height: data => data.height,

  async prepare({ api, config, utils }): Promise<HabitsData> {
    const raw = await recentCalendar(year => api.calendar(config.username, year))
    const summary = summarizeCalendar(raw, { weight: calendarWeight(api) })

    const peak = Math.max(...summary.byWeekday, 0)
    const rows: HabitDay[] = WEEKDAYS.map(({ label, index }) => ({
      label,
      value: summary.byWeekday[index],
      percent: peak > 0 ? (summary.byWeekday[index] / peak) * 100 : 0,
    }))

    const best = rows.reduce((top, day) => (day.value > top.value ? day : top), rows[0])

    return {
      days: rows,
      best: peak > 0 ? best.label : "—",
      total: utils.formatNumber(Math.round(summary.totalScore)),
      height: PADDING * 2 + TITLE_HEIGHT + BODY_HEIGHT,
    }
  },
}

export default habits
