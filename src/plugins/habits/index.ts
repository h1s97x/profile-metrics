/**
 * habits 插件 —— 活跃量在一周七天上的分布 + 最近按语言的提交分布。
 *
 * 数据源：GET /users/{username}/calendar（星期分布）
 *        + 可选的 `api.languageCommits()`（语言分布，仅 GitHub 实现）
 *
 * 上游的 habits 统计的是**提交时段**（几点提交），依赖 commit 的时间戳。
 * CNB 的 `/activities` 里 `commits[].time` 是数字且语义未定，
 * 拿它推时段没有依据，因此这里只做**星期分布** —— 这一项从日历就能算出来，口径可靠。
 *
 * 上游 habits.charts 有三张图（按小时 / 按星期 / 语言占比）。按小时那张我们拿不到
 * （缺逐条 commit 时间戳，见 README），按星期的这张本来就有；语言占比这张改用
 * GitHub 的 `commitContributionsByRepository` 补上 —— 服务端已按仓库聚合提交数，
 * 拿主语言相加即可，口径是「最近 30 天按语言的提交数」。
 * CNB 侧没有按语言的提交数据 → 这一项整块不出图，不拿仓库主语言冒充提交分布。
 *
 * 口径：按活跃量累计（不是活跃天数），这样「周三虽然只活跃过 2 天但每天都很猛」
 * 不会被淹没在天数里。活跃量按数据源能力选：CNB 用平台活跃分，GitHub 用每日总贡献数。
 */

import { calendarWeight, recentCalendar, summarizeCalendar } from "../shared.ts"
import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const PADDING = 8
const BODY_HEIGHT = 80
/** 事实行：图表下方一行 11px 灰字（活跃星期数 + 周末占比） */
const FACTS_HEIGHT = 18
/** 语言图几何：小标题 16 + 占比条 8 + 间距 8 + 图例行 18 */
const LANG_CAPTION = 16
const LANG_BAR = 8
const LANG_BAR_GAP = 8
const LANG_ROW = 18
const LANG_COLS = 3
/** 图例最多 2 行 × 3 列 = 6 格：前 5 种语言 + Other */
const LANG_MAX_ROWS = 2
const LANG_LIMIT = LANG_MAX_ROWS * LANG_COLS - 1
const OTHER_COLOR = "#8b949e"
/** 语言图的统计窗口（天）：与「最近」的语义一致 */
const LANGUAGE_DAYS = 30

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

export interface HabitLanguage {
  name: string
  color: string
  commits: number
  /** 占总提交数的比例 */
  percent: number
}

/** 语言图几何：与 classic 片段的排版一一对应，由插件算好、片段只取用 */
export interface HabitsLanguageBlock {
  caption: number
  bar: number
  barGap: number
  row: number
  rows: number
  cols: number
  height: number
}

export interface HabitsData {
  days: HabitDay[]
  best: string
  total: string
  /** 图表下方的事实行；无数据时为空数组且不占高度 */
  facts: string[]
  /** 事实行占用高度（0 = 不渲染） */
  factsHeight: number
  /** 最近按语言的提交分布；空数组 = 数据源不提供这张图 */
  languages: HabitLanguage[]
  /** 语言图几何；null = 不出图 */
  block: HabitsLanguageBlock | null
  /** 语言图统计窗口（天）；不出图时为 0 */
  languageDays: number
  /** 语言图的总提交数（已格式化）；不出图时为空串 */
  languageTotal: string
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

    // 事实行：只写从日历里算得出来的两项，不重复标题里已有的「peak 周几」
    const facts: string[] = []
    if (peak > 0) {
      const activeWeekdays = rows.filter(day => day.value > 0).length
      const weekend = (summary.byWeekday[0] ?? 0) + (summary.byWeekday[6] ?? 0)
      const share = summary.totalScore > 0 ? Math.round((weekend / summary.totalScore) * 100) : 0
      facts.push(`Active on ${activeWeekdays}/7 weekdays`, `Weekends ${share}% of activity`)
    }

    // 语言图：只有 GitHub 适配器实现了 languageCommits。接口缺席或抛错都降级为「不出图」，
    // 而不是让整块 habits 变成告警块 —— 这张图是加分项，不是这张卡的主体。
    let languages: HabitLanguage[] = []
    let languageTotal = 0
    if (typeof api.languageCommits === "function") {
      try {
        const entries = (await api.languageCommits(config.username, LANGUAGE_DAYS)) ?? []
        const merged = new Map<string, { color: string; commits: number }>()
        for (const entry of entries) {
          const commits = Number(entry?.commits) || 0
          if (commits <= 0) continue
          // 没有主语言的仓库（纯配置 / 文档）归到 Other
          const name = entry?.language || "Other"
          const current = merged.get(name) ?? { color: "", commits: 0 }
          current.commits += commits
          if (!current.color && entry?.color) current.color = String(entry.color)
          merged.set(name, current)
        }

        const sorted = [...merged]
          .map(([name, item]) => ({ name, color: item.color, commits: item.commits }))
          .sort((a, b) => b.commits - a.commits || a.name.localeCompare(b.name))
        languageTotal = sorted.reduce((sum, item) => sum + item.commits, 0)

        // 超出 6 格的合并进 Other；若 Other 已在格内就直接累加，避免出现两个 Other
        const head = sorted.slice(0, LANG_LIMIT)
        const restCommits = sorted.slice(LANG_LIMIT).reduce((sum, item) => sum + item.commits, 0)
        if (restCommits > 0) {
          const other = head.find(item => item.name === "Other")
          if (other) other.commits += restCommits
          else head.push({ name: "Other", color: OTHER_COLOR, commits: restCommits })
        }

        languages = head.map(item => ({
          name: item.name,
          // 颜色会插进 style 属性，必须过白名单
          color: utils.safeColor(item.color, OTHER_COLOR),
          commits: item.commits,
          percent: languageTotal > 0 ? (item.commits / languageTotal) * 100 : 0,
        }))
      } catch {
        languages = []
        languageTotal = 0
      }
    }

    const legendRows = Math.min(LANG_MAX_ROWS, Math.ceil(languages.length / LANG_COLS))
    const block: HabitsLanguageBlock | null = languages.length
      ? {
        caption: LANG_CAPTION,
        bar: LANG_BAR,
        barGap: LANG_BAR_GAP,
        row: LANG_ROW,
        rows: legendRows,
        cols: LANG_COLS,
        height: LANG_CAPTION + LANG_BAR + LANG_BAR_GAP + legendRows * LANG_ROW,
      }
      : null
    const factsHeight = facts.length ? FACTS_HEIGHT : 0

    return {
      days: rows,
      best: peak > 0 ? best.label : "—",
      total: utils.formatNumber(Math.round(summary.totalScore)),
      facts,
      factsHeight,
      languages,
      block,
      languageDays: block ? LANGUAGE_DAYS : 0,
      languageTotal: block ? utils.formatNumber(languageTotal) : "",
      height: PADDING * 2 + TITLE_HEIGHT + BODY_HEIGHT + factsHeight + (block?.height ?? 0),
    }
  },
}

export default habits
