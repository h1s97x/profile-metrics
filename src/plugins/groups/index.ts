/**
 * groups 插件 —— 参与的团队（CNB group / GitHub organization）。
 *
 * 数据源：用户详情里的计数 + 团队列表
 * - 用户详情带回 `group_list` 时直接用（GitHub：GraphQL `user.organizations`，
 *   含私有成员身份；公开列表端点 `/users/{u}/orgs` 看不到）
 * - 否则打列表端点：CNB `GET /users/{username}/groups`、GitHub `GET /users/{username}/orgs`
 *
 * CNB 的列表端点**未实测**：`Api` 接口里没有封装它，只能走 `api.request` 直连，
 * 而本地无令牌无法验证它是否存在、返回什么结构。
 * 因此这里做成「能用就用，拿不到就退化成计数」：
 * 请求失败或结构不符都不抛错，卡片照常渲染出计数，而不是把整块变成告警块。
 *
 * 两个平台的叫法不同（group / organization），标题与空态文案都由 prepare 按平台给出，
 * 模板只负责排版 —— 与 base / score 插件「标签数据驱动」的做法一致。
 */

import type { Plugin } from "../../types.ts"

const TITLE_HEIGHT = 24
const ROW_HEIGHT = 24
const ROW_GAP = 2
const PADDING = 8
const EMPTY_ROW = 24
/** 列表端点一次取够，避免计数与列表不一致 */
const PAGE_SIZE = 100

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
  /** 区块标题（Groups / Organizations） */
  title: string
  /** 计数单位（groups / organizations） */
  unit: string
  /** 列表为空时的文案 */
  empty: string
  /** 列表端点不可用时的文案 */
  unavailable: string
  /** 终端模板里 `ls ~/<path>` 的路径段 */
  path: string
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
    const github = config.platform === "github"
    const user = (await api.user(config.username)) ?? {}
    const fallbackTotal = Number(user.group_count) || 0

    let rows: GroupRow[] = []
    const fromUser = Array.isArray(user.group_list) ? user.group_list : null
    if (fromUser) {
      // 用户详情已带回团队列表（GitHub：含私有成员身份），不再打列表端点
      rows = fromUser.map(group => ({
        name: String(group?.name ?? group?.slug ?? ""),
        slug: String(group?.slug ?? group?.name ?? ""),
        repos: String(group?.repos ?? ""),
      })).filter(row => row.name)
    } else {
      let items: unknown[] = []
      try {
        // GitHub 的对应端点是 orgs；CNB 侧是未封装的 groups
        const pathname = github
          ? `/users/${encodeURIComponent(config.username)}/orgs`
          : `/users/${encodeURIComponent(config.username)}/groups`
        items = toList(await api.request(pathname, { query: { per_page: PAGE_SIZE, page_size: PAGE_SIZE } }))
      } catch {
        // 端点不存在 / 无权限都走这里：退化成计数，不拖垮整张卡片
        items = []
      }

      rows = items.map(item => {
        const group = (item ?? {}) as Record<string, unknown>
        return {
          // GitHub orgs 只有 login；CNB 可能给 name / nickname / slug / path
          name: String(group.name ?? group.nickname ?? group.login ?? group.slug ?? group.path ?? ""),
          slug: String(group.slug ?? group.path ?? group.login ?? ""),
          repos: String(group.repo_count ?? ""),
        }
      }).filter(row => row.name)
    }

    const shown = limit > 0 ? rows.slice(0, limit) : rows
    const body = shown.length ? shown.length * (ROW_HEIGHT + ROW_GAP) : EMPTY_ROW

    return {
      groups: shown,
      total: rows.length || fallbackTotal,
      countOnly: shown.length === 0,
      title: github ? "Organizations" : "Groups",
      unit: github ? "organizations" : "groups",
      empty: github ? "No organizations" : "No groups",
      unavailable: github ? "Organization list unavailable" : "Group list unavailable",
      path: github ? "orgs" : "groups",
      height: PADDING * 2 + TITLE_HEIGHT + body,
    }
  },
}

export default groups
