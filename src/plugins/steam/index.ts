/**
 * steam 插件 —— Steam 玩家资料与游戏时长。
 *
 * 第一个**第三方数据源**插件：不经过 CNB 的 `api.ts`，用 `client.ts` 直连
 * Steam Web API 与商店详情接口。版式与数据复刻 lowlighter/metrics 的 steam 插件：
 *
 *   - player          两列「图标 + 文字行」：昵称 / 等级 / 游戏数 / 总时长
 *   - most-played     按累计时长排序，每款游戏一块（图标 + 名称 + 类型 + 元信息 + 成就明细）
 *   - recently-played 按最近游玩时间排序，块结构相同
 *
 * 每款游戏的元信息行（时长 / 最近游玩 / 成就进度）与上游模板一致；
 * 类型来自商店详情，成就明细来自 schema + 玩家成就两个接口。
 * 单款游戏拿不到类型或成就时**省略该行/该区**而不是报错 —— 商店接口偶尔 403，
 * 不能让一个游戏的详情拖垮整块。
 *
 * 未配置 `user` / `token` 时不发请求，渲染一行提示 ——
 * 这是「用户还没配置」而非「配置了但出错」，因此不打断整张卡片。
 */

import type { Plugin } from "../../types.ts"
import { createSteamClient, gameIconUrl, mediaUrl } from "./client.ts"
import type { SteamClient, SteamGameStats, SteamOwnedGames, SteamPlayer } from "./client.ts"
import { MOCK_ACHIEVEMENTS, MOCK_GENRES, MOCK_LEVEL, MOCK_OWNED_GAMES, MOCK_PLAYER, mockAchievementIcon, mockGameIcon } from "./mock.ts"

// 各区块高度：与 partial 内联样式及 style.css 一一对应，改动需同步
const PADDING = 8
const HEADER = 24       // "Steam" 标题行
const BLOCK_GAP = 10    // 标题与各区块之间、区块之间的间距
const PLAYER_ROW = 20   // 玩家信息行（两列，每列两行）
const PLAYER_GAP = 4
const PLAYER = 2 * PLAYER_ROW + PLAYER_GAP
const SUB_TITLE = 20    // "Most played" / "Recently played" 小节标题
const GAME_GAP = 10     // 游戏块间距
const NAME_ROW = 16     // 游戏名行
const META_ROW = 14     // 元信息行（类型 / 时长 / 最近游玩 / 成就进度 / +N others）
const ACH_ROW = 26      // 单个成就明细块（图标 20 + 名称 14 + 描述 12）
const ACH_GAP = 2
const ICON = 32         // 游戏图标边长；块高低于它时以图标为准
const HINT = 20         // 提示行（未配置 / 空列表）

const SECTIONS = ["player", "most-played", "recently-played"]

/** 上游英文日期格式：22 Sept 2026（en-GB 的 Sept 是四字母缩写） */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"]

/** 多语言文案。只影响 steam 插件本身，不做全局国际化（其他插件保持英文） */
const MESSAGES = {
  en: {
    hint: "Configure steam_user and steam_token to display Steam data",
    level: (n: string) => `Steam level ${n}`,
    games: (n: number) => `${n} games`,
    playtime: (h: string) => `${h} hours played`,
    mostPlayed: "Most played",
    recentlyPlayed: "Recently played",
    noGames: "No games",
    noRecent: "No recent games",
    hours: (h: string) => `${h} hours played`,
    lastPlayed: (d: string) => (d ? `Last played on ${d}` : ""),
    achievements: (a: number, total: number) => `${a} / ${total} achievements unlocked`,
    more: (n: number) => `+${n} other${n === 1 ? "" : "s"}...`,
  },
  "zh-CN": {
    hint: "配置 steam_user 与 steam_token 后展示 Steam 数据",
    level: (n: string) => `Steam 等级 ${n}`,
    games: (n: number) => `${n} 个游戏`,
    playtime: (h: string) => `累计游玩 ${h} 小时`,
    mostPlayed: "最常玩",
    recentlyPlayed: "最近游玩",
    noGames: "暂无游戏",
    noRecent: "近期未玩游戏",
    hours: (h: string) => `游玩 ${h} 小时`,
    lastPlayed: (d: string) => (d ? `最近游玩：${d}` : ""),
    achievements: (a: number, total: number) => `已解锁 ${a} / ${total} 项成就`,
    more: (n: number) => `+${n} 个其他…`,
  },
} as const

type Locale = keyof typeof MESSAGES

function pickLocale(value: unknown): Locale {
  return value === "zh-CN" ? "zh-CN" : "en"
}

function formatDate(unixSeconds?: number, locale: Locale = "en"): string {
  if (!unixSeconds) return ""
  const date = new Date(unixSeconds * 1000)
  if (Number.isNaN(date.getTime())) return ""
  if (locale === "zh-CN") {
    return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日`
  }
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`
}

/**
 * 上游 `f(n)` 的数字缩写：b/m/k 三档，`toFixed(2).slice(0, 4)` 再剥掉结尾的 ".0"。
 * 语义与上游一致：1500 → "1.50k"，1000 → "1k"，420 → "420"。
 *
 * 与 `utils.formatNumber` 是同一套算法（后者已对齐上游），这里保留一份是因为
 * 游玩时长是小数小时：不足 1000 时要取整，上游/通用版是原样输出。
 */
function formatCount(value: number): string {
  for (const [unit, base] of [["b", 1e9], ["m", 1e6], ["k", 1e3]] as const) {
    if (value / base >= 1) {
      return `${(value / base).toFixed(2).slice(0, 4).replace(/[.]0*$/, "")}${unit}`
    }
  }
  return String(Math.round(value))
}

export interface SteamAchievementRow {
  icon: string
  name: string
  description: string
  unlocked: string
}

export interface SteamGame {
  id: string
  name: string
  /** 内联后的图标 data URI；空串表示无图标，partial 用色块兜底 */
  icon: string
  /** 类型标签，逗号连接；拿不到为空串（该行省略） */
  genres: string
  /** "420 hours played" */
  hours: string
  /** "Last played on 22 Sept 2026"；从未玩过为空串（该行省略） */
  played: string
  rateTotal: number
  rateAchieved: number
  /** "0 / 1 achievements unlocked"；游戏没有成就系统为空串（该行省略） */
  achievementsText: string
  /** 已解锁成就明细（受 achievements_limit 截断） */
  achievements: SteamAchievementRow[]
  /** 未展示的已解锁成就数（用于高度计算与是否渲染 +N） */
  more: number
  /** 未展示成就的中文/英文文案（+N others） */
  moreText: string
  /** 本块声明高度，随行数变化 */
  blockHeight: number
}

export interface SteamPlayerRow {
  name: string
  level: string
  /** "Steam level 42" / "Steam 等级 42" */
  levelLabel: string
}

export interface SteamData {
  sections: string[]
  player: SteamPlayerRow | null
  count: number
  /** 已格式化的总时长数值，如 "1.50k" */
  playtime: string
  /** 带语言的总时长文案，如 "1.50k hours played" / "累计游玩 1.50k 小时" */
  playtimeLabel: string
  /** 带语言的游戏数文案，如 "6 games" / "6 个游戏" */
  countLabel: string
  labels: {
    mostPlayed: string
    recentlyPlayed: string
    noGames: string
    noRecent: string
  }
  mostPlayed: SteamGame[]
  recentlyPlayed: SteamGame[]
  showPlayer: boolean
  showMostPlayed: boolean
  showRecentlyPlayed: boolean
  /** 未配置时的提示；已配置为空串 */
  hint: string
  height: number
}

interface SteamOptions {
  user: string
  token: string
  sections: string[]
  games_ignored: string[]
  games_limit: number
  recent_games_limit: number
  achievements_limit: number
  playtime_threshold: number
  locale: string
}

const gameBlockHeight = (game: SteamGame): number =>
  Math.max(ICON, NAME_ROW
    + (game.genres ? META_ROW : 0)
    + META_ROW
    + (game.played ? META_ROW : 0)
    + (game.rateTotal > 0 ? META_ROW : 0)
    + game.achievements.length * (ACH_ROW + ACH_GAP)
    + (game.more > 0 ? META_ROW : 0))

const sectionHeight = (rows: SteamGame[]): number =>
  SUB_TITLE + (rows.length
    ? rows.reduce((sum, row) => sum + gameBlockHeight(row) + GAME_GAP, 0)
    : HINT)

const steam: Plugin<SteamData> = {
  name: "steam",

  inputs: {
    user: {
      type: "string",
      default: "",
      description: "Steam 64 位账号 ID（steamid64）",
    },
    token: {
      type: "string",
      default: "",
      description: "Steam Web API key（https://steamcommunity.com/dev/apikey）",
    },
    sections: {
      type: "array",
      default: ["player", "most-played", "recently-played"],
      values: SECTIONS,
      description: "启用的区块，逗号分隔",
    },
    games_ignored: {
      type: "array",
      default: [],
      description: "忽略的游戏 App ID，如 440,620",
    },
    games_limit: {
      type: "number",
      default: 1,
      min: 0,
      max: 20,
      description: "常玩游戏展示上限，0 表示不展示列表",
    },
    recent_games_limit: {
      type: "number",
      default: 1,
      min: 0,
      max: 20,
      description: "最近游玩展示上限，0 表示不展示列表",
    },
    achievements_limit: {
      type: "number",
      default: 2,
      min: 0,
      max: 20,
      description: "每款游戏已解锁成就明细的展示上限，0 表示不展示明细",
    },
    playtime_threshold: {
      type: "number",
      default: 2,
      min: 0,
      description: "时长门槛（小时），低于它的游戏不展示",
    },
    locale: {
      type: "string",
      default: "en",
      values: ["en", "zh-CN"],
      description: "文案语言：en / zh-CN",
    },
  },

  height: data => data.height,

  async prepare({ config, utils, options }): Promise<SteamData> {
    const { user, token, games_ignored, games_limit, recent_games_limit, achievements_limit, playtime_threshold, locale } = options as SteamOptions
    const sections = [...new Set(options.sections as string[])]
    const mock = Boolean(config.mock)
    // user + token 都给了才算「已配置」；只给一半视为没配完，仍走提示分支
    const configured = mock || Boolean(user && token)
    const steam: SteamClient = createSteamClient()
    const localeKey = pickLocale(locale)
    const t = MESSAGES[localeKey]

    let owned: SteamOwnedGames | null = null
    let summary: SteamPlayer | null = null
    let level: number | null = null

    if (mock) {
      owned = MOCK_OWNED_GAMES
      summary = MOCK_PLAYER
      level = MOCK_LEVEL
    } else if (user && token) {
      ;[owned, summary, level] = await Promise.all([
        steam.ownedGames(user, token),
        steam.player(user, token),
        steam.level(user, token),
      ])
    }

    const ignored = new Set(games_ignored.map(String))
    const thresholdMinutes = playtime_threshold * 60
    const eligible = (owned?.games ?? [])
      .filter(game => game && !ignored.has(String(game.appid)) && (game.playtime_forever ?? 0) >= thresholdMinutes)

    const totalHours = Math.round((owned?.games ?? []).reduce((sum, game) => sum + (game.playtime_forever ?? 0), 0) / 60)

    /**
     * 类型与成就按 appid 逐个补齐（上游同样逐游戏请求）。
     * 失败兜底为空：类型拿不到省略类型行，成就拿不到省略成就区，
     * 不让单个游戏的详情接口问题演变成整卡告警。
     */
    const enrich = async (game: (typeof eligible)[number], index: number): Promise<SteamGame> => {
      const name = game.name || `App ${game.appid}`
      const [genres, stats] = await Promise.all([
        mock ? Promise.resolve(MOCK_GENRES[game.appid] ?? []) : steam.genres(game.appid).catch(() => []),
        mock
          ? Promise.resolve(MOCK_ACHIEVEMENTS[game.appid] ?? null)
          : steam.achievements(user, token, game.appid).catch(() => null as SteamGameStats | null),
      ])

      const genresText = genres.join(", ")
      const playedAt = formatDate(game.rtime_last_played, localeKey)
      const rateTotal = stats?.total ?? 0
      const rateAchieved = stats?.achieved ?? 0
      const shown = (stats?.unlocked ?? []).slice(0, achievements_limit)
      const more = Math.max(0, rateAchieved - shown.length)

      const achievementRows = await Promise.all(shown.map(async item => ({
        icon: mock
          ? mockAchievementIcon()
          : item.icon
            ? await utils.toDataUri(mediaUrl(game.appid, item.icon), { timeout: config.timeout })
            : "",
        name: item.name,
        description: item.description,
        unlocked: formatDate(item.unlocked, localeKey),
      })))

      const row: SteamGame = {
        id: String(game.appid),
        name,
        icon: mock
          ? mockGameIcon(name, index)
          : game.img_icon_url
            ? await utils.toDataUri(gameIconUrl(game.appid, game.img_icon_url), { timeout: config.timeout })
            : "",
        genres: genresText,
        hours: t.hours(formatCount(Math.round((game.playtime_forever ?? 0) / 60))),
        played: t.lastPlayed(playedAt),
        rateTotal,
        rateAchieved,
        achievementsText: rateTotal > 0 ? t.achievements(rateAchieved, rateTotal) : "",
        achievements: achievementRows,
        more,
        moreText: t.more(more),
        blockHeight: 0,
      }
      row.blockHeight = gameBlockHeight(row)
      return row
    }

    // limit 为 0 表示「不展示列表」（与上游「0 disables」一致），slice(0, 0) 即空
    const mostPlayedRaw = [...eligible]
      .sort((a, b) => (b.playtime_forever ?? 0) - (a.playtime_forever ?? 0))
      .slice(0, games_limit)
    const recentlyPlayedRaw = [...eligible]
      .filter(game => (game.rtime_last_played ?? 0) > 0)
      .sort((a, b) => (b.rtime_last_played ?? 0) - (a.rtime_last_played ?? 0))
      .slice(0, recent_games_limit)

    const mostPlayed = await Promise.all(mostPlayedRaw.map((game, index) => enrich(game, index)))
    const recentlyPlayed = await Promise.all(recentlyPlayedRaw.map((game, index) => enrich(game, index)))

    const showPlayer = configured && sections.includes("player") && Boolean(summary)
    const showMostPlayed = configured && sections.includes("most-played")
    const showRecentlyPlayed = configured && sections.includes("recently-played")

    const hint = configured ? "" : t.hint

    const blocks: number[] = []
    if (showPlayer) blocks.push(PLAYER)
    if (showMostPlayed) blocks.push(sectionHeight(mostPlayed))
    if (showRecentlyPlayed) blocks.push(sectionHeight(recentlyPlayed))

    const body = HEADER
      + (blocks.length
        ? blocks.reduce((sum, block) => sum + block + BLOCK_GAP, 0)
        : BLOCK_GAP + HINT)

    return {
      sections,
      player: showPlayer
        ? {
          name: summary!.personaname || user,
          level: level != null ? String(level) : "—",
          levelLabel: t.level(level != null ? String(level) : "—"),
        }
        : null,
      count: owned?.game_count ?? 0,
      playtime: formatCount(totalHours),
      playtimeLabel: t.playtime(formatCount(totalHours)),
      countLabel: t.games(owned?.game_count ?? 0),
      labels: {
        mostPlayed: t.mostPlayed,
        recentlyPlayed: t.recentlyPlayed,
        noGames: t.noGames,
        noRecent: t.noRecent,
      },
      mostPlayed,
      recentlyPlayed,
      showPlayer,
      showMostPlayed,
      showRecentlyPlayed,
      hint,
      height: PADDING * 2 + body,
    }
  },
}

export default steam
