/**
 * base 插件 —— 用户基础信息卡。
 *
 * 数据来源：GET /users/{username}
 * 可用字段：nickname/username/avatar/bio/company/location/site/created_at/
 *          follower_count/follow_count/repo_count/public_repo_count/stars_count/group_count/verified
 * GitHub 侧多三项身份区元信息：hireable / twitter / contributed_repo_count
 * （对应 isHireable / twitterUsername / repositoriesContributedTo.totalCount），
 * CNB 接口没有 → 字段缺席时不渲染。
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

import { DESIGN_WIDTH } from "../../layout.ts"
import { textWidth } from "../../svg.ts"
import type { Plugin } from "../../types.ts"

// 各区块高度：与 partial 内联样式及 style.css 一一对应，改动需同步
const PADDING = 8
const HEIGHT = {
  avatar: 104,   // 头像 64 + 身份区最小占位；文字行更多时按 identity 撑高
  stats: 46,     // 统计条：分隔线 + 16px 数字 + 12px 标签
}
// 统计条与身份区之间的间距
const STATS_MARGIN = 8
// 身份区文字行：行高 = 字号 × 1.3，行间距 2
const ROW = { name: 26, login: 18.2, bio: 18.2 }
const ROW_GAP = 2
const BIO_MAX_LINES = 2
/**
 * 元信息行（公司 / 地点 / 站点 / 招聘 / Twitter / 贡献仓库 / 加入时间）：16px 图标 + 12px 文字，行高 20。
 * 排版由**插件**按可用宽度流式换行算好（`metaRows`），片段只逐行渲染：
 * 放得下就并排，放不下才换行，最多 4 行 —— 之前固定「每行 2 项、各占一半」，
 * 长项（Contributed to 69 repositories）会被腰斩成 "Contributed to …"，把最有用的数字丢掉。
 * 行数决定高度，所以必须由插件算（与 achievements 的 `data.cell` 同一思路）。
 * 常量与 classic partial 里的排版一一对应，改动需同步。
 */
const META_ROW = 20
const META_GAP = 2
const META_BLOCK_GAP = 6
const META_MAX_ROWS = 4
const META_SIZE = 12
const META_ICON = 16
const META_ICON_GAP = 4
const META_ITEM_GAP = 12
/** renderer 的外层内边距（与 calendar 等插件同一口径：插件按默认 16 估算可用宽度） */
const CANVAS_PADDING = 16
/** 片段左右留白，与 classic partial 的 L / R 一致 */
const SIDE = 8
/** 头像边长与「头像右缘 → 文字列」的间距，与 classic partial 一致 */
const AVATAR_SIZE = 64
const AVATAR_GAP = 14

const SECTIONS = ["avatar", "stats"]

export interface BaseStat {
  label: string
  value: string
}

/** 元信息项：Octicons 图标名 + 展示文本 */
export interface BaseMetaField {
  icon: string
  text: string
}

export interface BaseData {
  name: string
  login: string
  avatar: string
  bio: string
  /** 单行元信息文本（terminal 模板用；classic 改用 metaFields 分行） */
  meta: string
  joined: string
  /** 元信息项：classic 模板按「图标 + 文本」每行两项排版 */
  metaFields: BaseMetaField[]
  /** 元信息按行分组（插件按可用宽度流式换行算好，片段只逐行渲染） */
  metaRows: BaseMetaField[][]
  verified: boolean
  stats: BaseStat[]
  showAvatar: boolean
  showStats: boolean
  /** 身份区（头像 + 文字）实际占位高度，partial 用它排版与垂直居中 */
  blockHeight: number
  height: number
}

/** 展示用短链：去掉协议与结尾斜杠，宽度紧张时能省下 8 个字符 */
function shortSite(site: string | undefined): string {
  return (site ?? "").replace(/^https?:\/\//i, "").replace(/\/+$/, "")
}

/** 一项元信息占的宽度：图标 + 图标与文字间距 + 文字（与 `h.metaRun` 的默认尺寸一致） */
function metaItemWidth(field: BaseMetaField): number {
  return META_ICON + META_ICON_GAP + textWidth(field.text, META_SIZE)
}

/**
 * 按可用宽度把元信息项流式排成行：放得下就并排，放不下换行；
 * 超过 `META_MAX_ROWS` 的尾部项丢弃（保前几项，与旧行为一致）。
 * 单项本身超宽仍独占一行，由片段按 `maxWidth` 截断。
 */
function packMetaRows(fields: BaseMetaField[], available: number): BaseMetaField[][] {
  const rows: BaseMetaField[][] = []
  let row: BaseMetaField[] = []
  let used = 0
  for (const field of fields) {
    const width = metaItemWidth(field)
    const next = row.length ? used + META_ITEM_GAP + width : width
    if (row.length && next > available) {
      rows.push(row)
      if (rows.length >= META_MAX_ROWS) return rows
      row = [field]
      used = width
      continue
    }
    row.push(field)
    used = next
  }
  if (row.length && rows.length < META_MAX_ROWS) rows.push(row)
  return rows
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
    const site = shortSite(user.site)
    // 元信息项：照上游 base 的 field 做法，一项一个图标，classic 分行渲染
    const metaFields: BaseMetaField[] = [
      user.company ? { icon: "organization", text: user.company } : null,
      user.location ? { icon: "location", text: user.location } : null,
      site ? { icon: "link", text: site } : null,
      // 以下三项只有 GitHub 接口给得出（isHireable / twitterUsername /
      // repositoriesContributedTo），CNB 侧字段缺席 → 不渲染，不拿别的数据冒充
      user.hireable ? { icon: "check", text: "Available for hire" } : null,
      user.twitter ? { icon: "message-square", text: `@${user.twitter}` } : null,
      user.contributed_repo_count
        ? { icon: "repo", text: `Contributed to ${utils.formatNumber(user.contributed_repo_count)} repositories` }
        : null,
      joined ? { icon: "calendar", text: `joined ${joined}` } : null,
    ].filter((field): field is BaseMetaField => field !== null)
    // 文字列可用宽度：有头像时扣掉头像列，与 classic partial 的 textW 同一算法
    const metaX = showAvatar ? SIDE + AVATAR_SIZE + AVATAR_GAP : SIDE
    const metaAvailable = DESIGN_WIDTH - CANVAS_PADDING * 2 - SIDE - metaX
    const metaRows = packMetaRows(metaFields, metaAvailable)
    // 身份区 = 昵称 + 用户名 + 简介（按两行最坏情况）+ 元信息行，行高与 partial 一致
    const identity = ROW.name + ROW_GAP + ROW.login
      + (user.bio ? ROW_GAP + ROW.bio * BIO_MAX_LINES : 0)
      + (metaRows.length ? META_BLOCK_GAP + metaRows.length * META_ROW + (metaRows.length - 1) * META_GAP : 0)
    const identityHeight = Math.ceil(identity)
    // 身份区实际占位：有头像时至少 104（头像 + 文字列），文字行更多时按实际行高撑高，
    // 否则文字行数少时统计条会被提前，文字就会压到数字上
    const blockHeight = showAvatar ? Math.max(HEIGHT.avatar, identityHeight) : identityHeight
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
      metaFields,
      metaRows,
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
