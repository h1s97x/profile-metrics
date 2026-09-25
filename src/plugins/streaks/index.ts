/**
 * streaks 插件 —— 连续活跃天数。
 *
 * 数据源：GET /users/{username}/calendar（与 calendar 插件同源）
 *
 * calendar 已经把 365 天画成热力图，但「我已经连续活跃多少天」
 * 从色块里看不出来，而这恰恰是最容易被追问的一个数。
 * 本插件把同一份数据换成三个标量：当前连续 / 最长连续 / 活跃天数。
 *
 * 口径见 `plugins/shared.ts` 的 `summarizeCalendar`：
 * 活跃 = 任意字段非 0；连续 = 相邻活跃日相差 1 天；
 * 最后一天若早于昨天，视作已中断（当前连续记 0）。
 */

import { recentCalendar, summarizeCalendar } from "../shared.ts"
import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const PADDING = 8
/** 数字区：与 base 的统计条同构，三块横排 */
const BODY_HEIGHT = 48

export interface StreaksData {
  current: number
  longest: number
  activeDays: number
  height: number
}

const streaks: Plugin<StreaksData> = {
  name: "streaks",

  height: data => data.height,

  async prepare({ api, config }): Promise<StreaksData> {
    const raw = await recentCalendar(year => api.calendar(config.username, year))
    const summary = summarizeCalendar(raw)

    return {
      current: summary.currentStreak,
      longest: summary.longestStreak,
      activeDays: summary.activeDays,
      height: PADDING * 2 + TITLE_HEIGHT + BODY_HEIGHT,
    }
  },
}

export default streaks
