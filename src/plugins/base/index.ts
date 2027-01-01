/**
 * base 插件 —— 用户基础信息卡。
 *
 * 数据来源：GET /users/{username}
 * 可用字段：nickname/username/avatar/bio/company/location/site/created_at/
 *          follower_count/follow_count/repo_count/public_repo_count/stars_count/group_count/verified
 *
 * 注意：上游 lowlighter/metrics 的 base 依赖 GraphQL 一次拿全，CNB 侧该接口已包含所需统计，无需额外请求。
 *
 * 上游的 base 拆成 header / repositories 等多个片段，由 core 的 config_order 决定顺序与启用；
 * 我们不引入 core，改为插件内用 `sections` 参数控制 ——
 * 顺序固定（头像 → 昵称 → bio → 统计），但每一块可关。
 *
 * 平台差异只有一处：GitHub 的组织叫 organization，统计标签随之改成 organizations
 * （计数仍走 `group_count` —— GitHub 适配器把 organizations.totalCount 归一到该字段）。
 */

import type { Plugin } from "../../types.ts"

// 各区块高度：与 partial 内联样式及 style.css 一一对应，改动需同步
const PADDING = 8
const HEIGHT = {
  avatar: 104,   // 头像 64 + 身份区（20/14/14/12 四级字号，最坏情况行高合计 102.2）
  stats: 46,     // 统计条：分隔线 + 16px 数字 + 12px 标签
}
// 统计条与身份区之间的间距
const STATS_MARGIN = 8
// 无头像时按 stackLines 的真实行高预留：行高 = 字号 × 1.3，行间距 2。
// 之前只按「昵称 26 + 简介 40 + 元信息 18」估算，漏了用户名行与行间距，
// 文字块被垂直居中后就会压到下面的统计条。
const ROW = { name: 26, login: 18.2, bio: 18.2, meta: 15.6 }
const ROW_GAP = 2
const BIO_MAX_LINES = 2

const SECTIONS = ["avatar", "stats"]

export interface BaseStat {
  label: string
  value: string
}

export interface BaseData {
  name: string
  login: string
  avatar: string
  bio: string
  meta: string
  joined: string
  verified: boolean
  stats: BaseStat[]
  showAvatar: boolean
  showStats: boolean
  /** 身份区（头像 + 文字）实际占位高度，partial 用它排版与垂直居中 */
  blockHeight: number
  height: number
}

interface BaseOptions {
  inline_avatar: boolean
  sections: string[]
}

const base: Plugin<BaseData> = {
  name: "base",

  inputs: {
    inline_avatar: {
      type: "boolean",
      default: true,
      description: "头像转 base64 内联，避免跨域与外链失效",
    },
    sections: {
      type: "array",
      default: ["avatar", "stats"],
      values: SECTIONS,
      description: "启用的区块，逗号分隔；关闭 stats 后只展示身份信息",
    },
  },

  height: data => data.height,

  async prepare({ api, config, utils, options }): Promise<BaseData> {
    const { inline_avatar: inlineAvatar, sections: declared } = options as BaseOptions
    const user = await api.user(config.username)
    const github = config.platform === "github"

    const stats = [
      { label: "followers", value: user.follower_count ?? 0 },
      { label: "following", value: user.follow_count ?? 0 },
      { label: "repositories", value: user.public_repo_count ?? user.repo_count ?? 0 },
      { label: "stars", value: user.stars_count ?? 0 },
      // GitHub 侧同一项叫 organizations
      { label: github ? "organizations" : "groups", value: user.group_count ?? 0 },
    ].filter(({ value }) => Number.isFinite(value))

    // 关闭内联时保留原始地址；接口可能返回空值，兜底空串避免 undefined 进入模板
    const avatar = inlineAvatar
      ? await utils.toDataUri(user.avatar, { timeout: config.timeout })
      : user.avatar ?? ""

    // 去重保持幂等：`sections: avatar,avatar` 不应重复计高
    const sections = [...new Set(declared)]
    const showAvatar = sections.includes("avatar")
    const showStats = sections.includes("stats")

    // 无头像时身份区不占 104px，改为按真实文字行数预留
    const metaText = utils.compact([user.company, user.location, user.site]).join(" · ")
    const joined = utils.formatDate(user.created_at)
    // 模板里元信息行 = meta 或 joined 任一存在就会渲染，行高必须按这个口径预留
    const identity = ROW.name + ROW_GAP + ROW.login
      + (user.bio ? ROW_GAP + ROW.bio * BIO_MAX_LINES : 0)
      + (metaText || joined ? ROW_GAP + ROW.meta : 0)
    const identityHeight = Math.ceil(identity)
    // 身份区实际占位：有头像时固定 104（头像 + 文字列），partial 必须按它排版，
    // 否则文字行数少时统计条会被提前，文字就会压到数字上
    const blockHeight = showAvatar ? HEIGHT.avatar : identityHeight
    const height = PADDING * 2
      + blockHeight
      + (showStats ? STATS_MARGIN + HEIGHT.stats : 0)

    return {
      name: user.nickname || user.username,
      login: user.username,
      avatar,
      bio: user.bio || "",
      meta: metaText,
      joined,
      verified: Boolean(user.verified),
      stats: showStats
        ? stats.map(({ label, value }) => ({ label, value: utils.formatNumber(value) }))
        : [],
      showAvatar,
      showStats,
      // 身份区（头像 + 文字）实际占位高度，partial 用它排版与垂直居中
      blockHeight,
      height,
    }
  },
}

export default base
