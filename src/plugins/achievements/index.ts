/**
 * achievements 插件 —— 成就徽章墙。
 *
 * 数据源：GET /users/{username} + /calendar + /activities
 * 三个接口的数据其他插件都在用，本插件只是把它们换成一组阈值：
 * 「仓库数到 10 / 50 / 100」「连续活跃到 7 / 30 / 100 天」……
 *
 * 为什么不新增接口：CNB 没有成就系统，这套徽章是**从已有计数推出来**的，
 * 本质上是对同一份数据的另一种视图 —— 与上游 achievements 插件同理。
 *
 * 每个目标只出**已达成的最高档**一枚徽章，而不是四档全出：
 * 8 个目标 × 4 档 = 32 枚，卡片会变成一堵墙，反而看不出哪档是真的。
 */

import { recentCalendar, summarizeCalendar } from "../shared.ts"
import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const PADDING = 8
const EMPTY_ROW = 24
/** 徽章格：成就环 44 + 名称 14 + 计数胶囊 16 + 行距 6（与 classic partial 的几何一致） */
const CELL_HEIGHT = 80
const CELL_GAP = 8

interface Goal {
  key: string
  /** 标签里跟在档位后面的名词 */
  unit: string
  icon: string
  color: string
  value: number
  tiers: number[]
}

export interface AchievementBadge {
  key: string
  icon: string
  label: string
  color: string
  reached: boolean
  target: number
  /**
   * 距下一档的进度（0–1），就是成就环的弧长 —— 与上游 lowlighter/metrics 的 gauge 同一口径：
   * 未达成看第一档，已达成看再上一档，已到最高档记 1（整圈）。
   */
  progress: number
}

export interface AchievementsData {
  badges: AchievementBadge[]
  unlocked: number
  height: number
}

interface AchievementsOptions {
  limit: number
  locked: boolean
}

const achievements: Plugin<AchievementsData> = {
  name: "achievements",

  inputs: {
    limit: {
      type: "number",
      default: 8,
      min: 0,
      max: 24,
      description: "展示的徽章数量，0 表示全部",
    },
    locked: {
      type: "boolean",
      default: false,
      description: "是否一并展示尚未达成的下一档",
    },
  },

  height: data => data.height,

  async prepare({ api, config, options }): Promise<AchievementsData> {
    const { limit, locked } = options as AchievementsOptions

    const [user, activities] = await Promise.all([
      api.user(config.username),
      api.activities(config.username),
    ])
    const summary = summarizeCalendar(await recentCalendar(year => api.calendar(config.username, year)))

    const goals: Goal[] = [
      { key: "repos", unit: "repos", icon: "package", color: "#4c6ef5", value: Number(user?.repo_count) || 0, tiers: [1, 10, 50, 100] },
      { key: "stars", unit: "stars", icon: "star", color: "#f59f00", value: Number(user?.stars_count) || 0, tiers: [1, 10, 100, 1000] },
      { key: "followers", unit: "followers", icon: "users", color: "#e64980", value: Number(user?.follower_count) || 0, tiers: [1, 10, 100, 1000] },
      { key: "commits", unit: "commits", icon: "git-commit", color: "#2f9e44", value: Number(activities?.commit_count) || 0, tiers: [10, 100, 1000, 5000] },
      { key: "reviews", unit: "reviews", icon: "eye", color: "#d6336c", value: Number(activities?.code_review_count) || 0, tiers: [1, 10, 100, 500] },
      { key: "prs", unit: "pull requests", icon: "git-pull-request", color: "#1c7ed6", value: Number(activities?.pull_request_count) || 0, tiers: [1, 10, 100, 500] },
      { key: "days", unit: "active days", icon: "calendar", color: "#7048e8", value: summary.activeDays, tiers: [10, 50, 200, 365] },
      { key: "streak", unit: "day streak", icon: "zap", color: "#0ca678", value: summary.longestStreak, tiers: [3, 7, 30, 100] },
    ]

    const badges: AchievementBadge[] = goals.map(goal => {
      // 已达成的档位里取最高的一档
      const reachedTiers = goal.tiers.filter(tier => goal.value >= tier)
      if (reachedTiers.length) {
        const target = reachedTiers[reachedTiers.length - 1]
        const next = goal.tiers[goal.tiers.indexOf(target) + 1]
        return {
          key: goal.key,
          icon: goal.icon,
          label: `${target} ${goal.unit}`,
          color: goal.color,
          reached: true,
          target,
          progress: next ? Math.min(1, goal.value / next) : 1,
        }
      }
      return {
        key: goal.key,
        icon: goal.icon,
        label: `${goal.tiers[0]} ${goal.unit}`,
        color: goal.color,
        reached: false,
        target: goal.tiers[0],
        progress: Math.min(1, goal.value / goal.tiers[0]),
      }
    })

    // 稀有度 = 达成档位在 tiers 里的下标，越高越靠前；同档位保持目标声明顺序
    const tierIndex = (badge: AchievementBadge): number =>
      goals.find(goal => goal.key === badge.key)?.tiers.indexOf(badge.target) ?? 0
    const order = (badge: AchievementBadge): number =>
      goals.findIndex(goal => goal.key === badge.key)

    const unlocked = badges.filter(badge => badge.reached)
    unlocked.sort((a, b) => tierIndex(b) - tierIndex(a) || order(a) - order(b))

    const listed = locked
      ? [...unlocked, ...badges.filter(badge => !badge.reached)]
      : unlocked
    const shown = limit > 0 ? listed.slice(0, limit) : listed

    const rows = Math.ceil(shown.length / 4)
    const body = shown.length ? rows * CELL_HEIGHT + Math.max(0, rows - 1) * CELL_GAP : EMPTY_ROW

    return {
      badges: shown,
      unlocked: unlocked.length,
      height: PADDING * 2 + TITLE_HEIGHT + body,
    }
  },
}

export default achievements
