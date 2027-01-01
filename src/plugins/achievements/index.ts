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
import { outputPx, scaleFor } from "../../layout.ts"
import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const PADDING = 8
const EMPTY_ROW = 24
const CELL_GAP = 8

/** 档位字母：按「已达成的最高档在 tiers 里的下标」取 C / B / A / S，未达成记 X（上游 rank 口径） */
const RANKS = ["C", "B", "A", "S"] as const
export type AchievementRank = (typeof RANKS)[number] | "X"

/** 档位名（上游 prefix）：S=Master / A=Super / B=Great，最低档与未达成为空 */
const RANK_PREFIX: Record<AchievementRank, string> = { S: "Master", A: "Super", B: "Great", C: "", X: "" }

/** 档位配色（上游 achievements 的 primary 色），只用来给档位名行着色 */
const RANK_COLOR: Record<AchievementRank, string> = {
  S: "#EB355E",
  A: "#B59151",
  B: "#7D6CFF",
  C: "#2088FF",
  X: "#7A7A7A",
}

interface Goal {
  key: string
  /** 标签里跟在档位后面的名词 */
  unit: string
  icon: string
  color: string
  value: number
  tiers: number[]
}

/**
 * 单元格几何（设计坐标系）。
 *
 * 上游 compact 成就格是按 480px 下的绝对像素排的（档位名 10px / 成就环 44px / 计数 10px），
 * 与仓库计数行同理用 outputPx 换算回设计坐标系：卡片加宽时格子不跟着放大，
 * 一格里塞下的信息量与上游一致。
 *
 * 插件按 config.width 算好放进 data.cell，classic 片段直接取用 ——
 * 高度契约要求「插件声明的高度」与「片段排出来的版」严格一致，两处各算一份必然对不齐。
 */
export interface AchievementCell {
  prefixSize: number
  prefixHeight: number
  nameSize: number
  nameHeight: number
  /** 名称行与成就环之间的间距 */
  nameGap: number
  /** 成就环边长（上游 `.achievement .icon` 的 44×44） */
  ring: number
  /** 成就环与计数胶囊之间的间距 */
  pillGap: number
  pillSize: number
  /** 胶囊高度 = 字号 + 6（`svg.ts` 的 `pill()` 固定内边距） */
  pillHeight: number
  /** 格高 = 上面各项之和，向上取整（留出的不到 1px 落在格底，不影响观感） */
  height: number
}

function cellMetrics(scale: number): AchievementCell {
  const prefixSize = outputPx(10, scale)
  const prefixHeight = outputPx(13, scale)
  // 名称用 12px 而不是上游的 14px：我们的名称是「100 followers」这类带阈值的短语，
  // 比上游的单词成就名长，14px 在 4 列格宽下会被截断
  const nameSize = outputPx(12, scale)
  const nameHeight = outputPx(15, scale)
  const nameGap = outputPx(2, scale)
  const ring = outputPx(44, scale)
  const pillGap = outputPx(1, scale)
  const pillSize = outputPx(10, scale)
  const pillHeight = pillSize + 6
  const height = Math.ceil(prefixHeight + nameHeight + nameGap + ring + pillGap + pillHeight)
  return { prefixSize, prefixHeight, nameSize, nameHeight, nameGap, ring, pillGap, pillSize, pillHeight, height }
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
  /** 档位字母（上游 rank）：已达成的最高档 C / B / A / S，未达成 X */
  rank: AchievementRank
  /** 档位名（上游 prefix）：Master / Super / Great；最低档与未达成为空 */
  prefix: string
  /** 档位配色，档位名行用 */
  rankColor: string
  /** 当前实际数值（上游 `.value`）：计数胶囊里显示的是它，不是档位阈值 */
  value: number
}

export interface AchievementsData {
  badges: AchievementBadge[]
  unlocked: number
  height: number
  cell: AchievementCell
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

  async prepare({ api, config, options, utils }): Promise<AchievementsData> {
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
      { key: "prs", unit: "PRs", icon: "git-pull-request", color: "#1c7ed6", value: Number(activities?.pull_request_count) || 0, tiers: [1, 10, 100, 500] },
      { key: "days", unit: "active days", icon: "calendar", color: "#7048e8", value: summary.activeDays, tiers: [10, 50, 200, 365] },
      { key: "streak", unit: "day streak", icon: "zap", color: "#0ca678", value: summary.longestStreak, tiers: [3, 7, 30, 100] },
    ]

    const badges: AchievementBadge[] = goals.map(goal => {
      // 已达成的档位里取最高的一档
      const reachedTiers = goal.tiers.filter(tier => goal.value >= tier)
      if (reachedTiers.length) {
        const index = reachedTiers.length - 1
        const target = goal.tiers[index]
        const next = goal.tiers[index + 1]
        const rank = RANKS[Math.min(index, RANKS.length - 1)]
        return {
          key: goal.key,
          icon: goal.icon,
          label: `${utils.formatNumber(target)} ${goal.unit}`,
          color: goal.color,
          reached: true,
          target,
          progress: next ? Math.min(1, goal.value / next) : 1,
          rank,
          prefix: RANK_PREFIX[rank],
          rankColor: RANK_COLOR[rank],
          value: goal.value,
        }
      }
      return {
        key: goal.key,
        icon: goal.icon,
        label: `${utils.formatNumber(goal.tiers[0])} ${goal.unit}`,
        color: goal.color,
        reached: false,
        target: goal.tiers[0],
        progress: Math.min(1, goal.value / goal.tiers[0]),
        rank: "X",
        prefix: RANK_PREFIX.X,
        rankColor: RANK_COLOR.X,
        value: goal.value,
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

    const cell = cellMetrics(scaleFor(config.width))
    const rows = Math.ceil(shown.length / 4)
    const body = shown.length ? rows * cell.height + Math.max(0, rows - 1) * CELL_GAP : EMPTY_ROW

    return {
      badges: shown,
      unlocked: unlocked.length,
      height: PADDING * 2 + TITLE_HEIGHT + body,
      cell,
    }
  },
}

export default achievements
