/**
 * groups 插件 —— 参与的团队。
 *
 * 数据源：GET /users/{username}（group_count）+ GET /users/{username}/groups（列表）
 *
 * 列表端点**未实测**：`Api` 接口里没有封装它，只能走 `api.request` 直连，
 * 而本地无令牌无法验证它是否存在、返回什么结构。
 * 因此这里做成「能用就用，拿不到就退化成计数」：
 * 请求失败或结构不符都不抛错，卡片照常渲染出 `group_count`，
 * 而不是把整块变成告警块。
 */

import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const ROW_HEIGHT = 24
const ROW_GAP = 2
const PADDING = 8
const EMPTY_ROW = 24

export interface GroupRow {
  name: string
  slug: string
  repos: string
}

export interface GroupsData {
  groups: GroupRow[]
  total: number
  /** 列表端点不可用时为 true —— 模板据此改用「仅计数」的呈现 */
  countOnly: boolean
  height: number
}

interface GroupsOptions {
  limit: number
}

/** 端点可能返回数组，也可能包一层；都试一遍，取不到就当没有 */
function toList(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload
  if (payload && typeof payload === "object") {
    for (const key of ["list", "data", "groups", "items"]) {
      const value = (payload as Record<string, unknown>)[key]
      if (Array.isArray(value)) return value
    }
  }
  return []
}

const groups: Plugin<GroupsData> = {
  name: "groups",

  inputs: {
    limit: {
      type: "number",
      default: 5,
      min: 0,
      max: 20,
      description: "展示的团队数量，0 表示全部",
    },
  },

  height: data => data.height,

  async prepare({ api, config, options }): Promise<GroupsData> {
    const { limit } = options as GroupsOptions
    const user = (await api.user(config.username)) ?? {}
    const fallbackTotal = Number(user.group_count) || 0

    let items: unknown[] = []
    try {
      items = toList(await api.request(`/users/${encodeURIComponent(config.username)}/groups`))
    } catch {
      // 端点不存在 / 无权限都走这里：退化成计数，不拖垮整张卡片
      items = []
    }

    const rows: GroupRow[] = items.map(item => {
      const group = (item ?? {}) as Record<string, unknown>
      return {
        name: String(group.name ?? group.nickname ?? group.slug ?? group.path ?? ""),
        slug: String(group.slug ?? group.path ?? ""),
        repos: String(group.repo_count ?? ""),
      }
    }).filter(row => row.name)

    const shown = limit > 0 ? rows.slice(0, limit) : rows
    const body = shown.length ? shown.length * (ROW_HEIGHT + ROW_GAP) : EMPTY_ROW

    return {
      groups: shown,
      total: rows.length || fallbackTotal,
      countOnly: shown.length === 0,
      height: PADDING * 2 + TITLE_HEIGHT + body,
    }
  },
}

export default groups
