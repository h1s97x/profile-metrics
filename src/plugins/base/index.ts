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
  avatar: 104,   // 头像 64 + 身份区（20/14/14/12 四级字号）
  stats: 46,     // 统计条：分隔线 + 16px 数字 + 12px 标签
}
// 统计条与身份区之间的间距
const STATS_MARGIN = 8
// 无头像时按文字行估算：昵称 26 + 简介 40 + 元信息 18
const NAME_ROW = 26
const BIO_ROW = 40
const META_ROW = 18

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
  identityHeight: number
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

    // 无头像时身份区不占 104px，改为按文字行数估算
    const identity = NAME_ROW
      + (user.bio ? BIO_ROW : 0)
      + (utils.compact([user.company, user.location, user.site]).length ? META_ROW : 0)
    const identityHeight = Math.max(NAME_ROW, identity)
    const height = PADDING * 2
      + (showAvatar ? HEIGHT.avatar : identityHeight)
      + (showStats ? STATS_MARGIN + HEIGHT.stats : 0)

    return {
      name: user.nickname || user.username,
      login: user.username,
      avatar,
      bio: user.bio || "",
      meta: utils.compact([user.company, user.location, user.site]).join(" · "),
      joined: utils.formatDate(user.created_at),
      verified: Boolean(user.verified),
      stats: showStats
        ? stats.map(({ label, value }) => ({ label, value: utils.formatNumber(value) }))
        : [],
      showAvatar,
      showStats,
      // 关闭头像时不再有左侧留白，布局改为纯文本
      identityHeight,
      height,
    }
  },
}

export default base
