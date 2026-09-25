/**
 * 日历数据的共用汇总。
 *
 * `streaks` / `score` / `habits` / `achievements` 四个插件都要从同一份
 * `GET /users/{username}/calendar` 返回里算「连续天数」「月度分布」「星期分布」。
 * 各写一份最容易漂移的是**活跃天数的定义**（见 `active`），
 * 口径一旦不一致，卡片上两块数字会互相打架，因此收敛到这里。
 *
 * 这里只有纯函数，不是插件 —— 不进 registry，也不参与参数解析。
 */

import type { Calendar, CalendarEntry } from "../api.ts"

const DAY = 24 * 60 * 60 * 1000

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export interface DayStat {
  key: string
  date: Date
  /** 当日活跃分（浮点，来自 score 字段） */
  score: number
  commits: number
  /**
   * 是否活跃：**任意字段非 0**，与 calendar 插件一致。
   * 不等价于 `commit_count > 0` —— 实测存在 `{"score":5,"commit_count":0}` 这种数据。
   */
  active: boolean
}

export interface MonthStat {
  /** YYYYMM */
  key: string
  label: string
  score: number
}

export interface CalendarSummary {
  /** 仅含「有活动」的日期，升序。缺失日期即不活跃，不补零 */
  days: DayStat[]
  activeDays: number
  totalScore: number
  /** 单日最高活跃分 */
  peak: number
  /** 活跃日的人均活跃分；无活跃日时为 0 */
  average: number
  /** 截至今天（或昨天）的连续活跃天数；已中断则为 0 */
  currentStreak: number
  longestStreak: number
  /** 下标 0 = 周日 … 6 = 周六，按活跃分累计 */
  byWeekday: number[]
  /** 最近 N 个月，按活跃分累计；没有数据的月份补 0 */
  months: MonthStat[]
}

/** 解析 `YYYYMMDD`（允许带连字符，实测两种都出现过） */
function parseKey(rawKey: string): Date | null {
  const key = String(rawKey).replace(/\D/g, "")
  if (key.length !== 8) return null
  const year = Number(key.slice(0, 4))
  const month = Number(key.slice(4, 6)) - 1
  const day = Number(key.slice(6, 8))
  const date = new Date(Date.UTC(year, month, day))
  // 拒绝 20260231 这类不存在的日期：Date.UTC 会静默进位到下个月
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return null
  return date
}

/**
 * 汇总日历。
 *
 * @param raw   接口返回值（只含有活动的日期，可能为 null / {}）
 * @param now   计算「今天」的基准，供测试注入固定时间
 */
export function summarizeCalendar(
  raw: Calendar | null | undefined,
  { months = 12, now = new Date() }: { months?: number; now?: Date } = {},
): CalendarSummary {
  const days: DayStat[] = []

  for (const [rawKey, entry] of Object.entries(raw ?? {})) {
    const date = parseKey(String(rawKey))
    if (!date) continue

    const record = (entry ?? {}) as CalendarEntry
    const values = Object.values(record).map(value => Number(value) || 0)
    if (values.every(value => value === 0)) continue

    days.push({
      key: String(rawKey).replace(/\D/g, ""),
      date,
      score: Number(record.score) || 0,
      commits: Number(record.commit_count) || 0,
      active: true,
    })
  }

  days.sort((a, b) => a.date.getTime() - b.date.getTime())

  let activeDays = 0
  let totalScore = 0
  let peak = 0
  const byWeekday = Array.from({ length: 7 }, () => 0)

  for (const day of days) {
    activeDays++
    totalScore += day.score
    if (day.score > peak) peak = day.score
    byWeekday[day.date.getUTCDay()] += day.score
  }

  // 连续天数：接口只返回活跃日，因此相邻两项相差 1 天即为连续
  let longestStreak = 0
  let currentStreak = 0
  let run = 0
  let previous: number | null = null

  for (const day of days) {
    const time = day.date.getTime()
    run = previous !== null && Math.round((time - previous) / DAY) === 1 ? run + 1 : 1
    previous = time
    if (run > longestStreak) longestStreak = run
    currentStreak = run
  }

  // 最后一个活跃日若不是今天或昨天，连续已经断了
  const last = days[days.length - 1]
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const gap = last ? Math.round((today - last.date.getTime()) / DAY) : Number.POSITIVE_INFINITY
  if (gap > 1) currentStreak = 0

  const buckets: MonthStat[] = []
  const index = new Map<string, MonthStat>()
  for (let offset = months - 1; offset >= 0; offset--) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1))
    const key = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}`
    const bucket: MonthStat = { key, label: MONTH_LABELS[date.getUTCMonth()], score: 0 }
    buckets.push(bucket)
    index.set(key, bucket)
  }

  for (const day of days) {
    const bucket = index.get(day.key.slice(0, 6))
    if (bucket) bucket.score += day.score
  }

  return {
    days,
    activeDays,
    totalScore,
    peak,
    average: activeDays > 0 ? totalScore / activeDays : 0,
    currentStreak,
    longestStreak,
    byWeekday,
    months: buckets,
  }
}

/**
 * 拉取「最近两年」的日历并合并。
 *
 * 为什么不只请求一次：不传 `year` 时接口返回哪一年没有保证（文档未定义），
 * 而月度分布要跨年（最近 12 个月含去年最后几个月）。
 * 显式请求两年再合并，结果才是确定的。
 */
export async function recentCalendar(
  load: (year: number) => Promise<Calendar | null | undefined>,
  { now = new Date() }: { now?: Date } = {},
): Promise<Calendar> {
  const year = now.getUTCFullYear()
  const [current, previous] = await Promise.all([load(year), load(year - 1)])
  // 同一天出现在两份返回里时以当前年份为准：后展开的覆盖先展开的
  return { ...(previous ?? {}), ...(current ?? {}) }
}
