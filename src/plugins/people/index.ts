/**
 * people 插件 —— 粉丝 / 关注 / 互关。
 *
 * 数据源：GET /users/{username}/followers、GET /users/{username}/following，
 * 计数另取 GET /users/{username} 的 follower_count / follow_count。
 *
 * 为什么计数不直接用列表长度：两个关系接口只取第一页（PAGE_SIZE 条），
 * 粉丝过百时列表长度并不等于总数；而用户接口里的计数是准确的。
 * 列表只用于「展示具体是谁 + 算互关」，数量与列表分开取。
 *
 * 实测要点：
 * - 关系接口只返回 4 个字段（nickname / username / is_following / freeze），**不含 avatar**，
 *   因此做不成上游 people 插件那种头像墙 —— 那需要对每个用户再请求一次用户接口（N+1）
 * - `is_following` 的语义在两个列表里并不对称，互关一律用「两边集合的交集」判定，不依赖该字段
 */

import type { ApiUser, Person } from "../../api.ts"
import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const ROW_HEIGHT = 24
const ROW_GAP = 2
const PADDING = 8
const EMPTY_HEIGHT = 24
// people 回答的是"认识的人"，不是完整名单；翻页会把请求数放大到 N 页，不值当
const PAGE_SIZE = 100

export interface PeopleRow {
  name: string
  login: string
  mutual: boolean
}

export interface PeopleData {
  rows: PeopleRow[]
  followers: number
  following: number
  mutual: number
  height: number
}

interface PeopleOptions {
  limit: number
  source: string[]
}

const asList = (value: unknown): Person[] => (Array.isArray(value) ? value as Person[] : [])

const people: Plugin<PeopleData> = {
  name: "people",

  inputs: {
    limit: {
      type: "number",
      default: 5,
      min: 0,
      max: 50,
      description: "展示的用户数，0 表示不展示列表",
    },
    source: {
      type: "array",
      default: ["mutual", "followers"],
      values: ["mutual", "followers", "following"],
      description: "列表来源与顺序，先出现的优先展示",
    },
  },

  height: data => data.height,

  async prepare({ api, config, options }): Promise<PeopleData> {
    const { limit, source } = options as PeopleOptions

    const [user, followers, following] = await Promise.all([
      api.user(config.username).catch(() => ({} as ApiUser)),
      api.followers(config.username, 1, PAGE_SIZE),
      api.following(config.username, 1, PAGE_SIZE),
    ])

    const followerList = asList(followers)
    const followingList = asList(following)

    const followerNames = new Set(followerList.map(person => person.username))
    // 互关 = 我关注的人里也关注了我的。两边取交集，不依赖 is_following 字段
    const mutualList = followingList.filter(person => followerNames.has(person.username))
    const mutualNames = new Set(mutualList.map(person => person.username))

    const pools: Record<string, Person[]> = {
      mutual: mutualList,
      followers: followerList,
      following: followingList,
    }

    const seen = new Set<string>()
    const rows: PeopleRow[] = []
    for (const key of source) {
      for (const person of pools[key] ?? []) {
        if (!person?.username || seen.has(person.username)) continue
        seen.add(person.username)
        rows.push({
          name: person.nickname || person.username,
          login: person.username,
          mutual: mutualNames.has(person.username),
        })
      }
    }

    const visible = limit > 0 ? rows.slice(0, limit) : []
    const body = visible.length ? visible.length * (ROW_HEIGHT + ROW_GAP) : EMPTY_HEIGHT

    return {
      rows: visible,
      // 计数以用户接口为准，列表长度只作兜底（它最多只有一页）
      followers: Number(user?.follower_count) || followerList.length,
      following: Number(user?.follow_count) || followingList.length,
      mutual: mutualNames.size,
      height: PADDING * 2 + TITLE_HEIGHT + body,
    }
  },
}

export default people
