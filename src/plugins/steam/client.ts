/**
 * Steam Web API 客户端。
 *
 * 与 CNB Open API 无关 —— steam 是第一个第三方数据源插件，
 * 因此不经过 `src/api.ts`，在这里维护自己的请求与解析。
 * 接口与 lowlighter/metrics 的 steam 插件对齐：
 *
 *   - GetOwnedGames        https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/
 *   - GetPlayerSummaries   https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/
 *   - GetSteamLevel        https://api.steampowered.com/IPlayerService/GetSteamLevel/v1/
 *
 * 三者都需要 `key`（Steam Web API key），`steamid` 为 64 位账号 ID。
 */

const ENDPOINT = "https://api.steampowered.com"

/** GetOwnedGames 返回的单条游戏 */
export interface SteamGameRaw {
  appid: number
  name?: string
  /** 累计游玩分钟数 */
  playtime_forever?: number
  /** 最近游玩时间（Unix 秒） */
  rtime_last_played?: number
  /** 32×32 图标的 hash，拼接 media.steampowered.com 得到完整 URL */
  img_icon_url?: string
}

export interface SteamOwnedGames {
  game_count: number
  games: SteamGameRaw[]
}

export interface SteamPlayer {
  personaname?: string
  avatar?: string
  avatarmedium?: string
  avatarfull?: string
  timecreated?: number
}

interface SteamResponse<T> {
  response: T
}

/** 单个成就明细 */
export interface SteamAchievement {
  id: string
  name: string
  description: string
  /** 图标 hash，由插件拼接 media URL 再内联 */
  icon: string
  achieved: boolean
  /** 解锁时间（Unix 秒） */
  unlocked: number
}

/** 成就进度：total 来自游戏 schema，achieved 是该玩家已解锁数 */
export interface SteamGameStats {
  total: number
  achieved: number
  /** 已解锁的成就明细（按解锁时间倒序） */
  unlocked: SteamAchievement[]
}

/** Steam 媒体资源完整 URL（游戏/成就图标共用 media.steampowered.com） */
export function mediaUrl(appid: number | string, hash: string): string {
  return `https://media.steampowered.com/steamcommunity/public/images/apps/${appid}/${hash}.jpg`
}

/** 游戏图标完整 URL（32×32） */
export function gameIconUrl(appid: number | string, hash: string): string {
  return mediaUrl(appid, hash)
}

async function get<T>(pathname: string, query: Record<string, string | number>): Promise<T | null> {
  const url = new URL(pathname.replace(/^\//, ""), ENDPOINT.endsWith("/") ? ENDPOINT : `${ENDPOINT}/`)
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value))
  }

  const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) {
    throw new Error(`Steam API ${response.status} ${response.statusText} — ${pathname}`)
  }
  const body = (await response.json()) as SteamResponse<T>
  return body?.response ?? null
}

/**
 * 商店详情不走 Web API 的 `response` 包装，返回的是 `{ [appid]: { data } }`。
 * 无需 key，但个别应用会 403 / 缺 data，调用方需自行兜底。
 */
async function store(appid: number | string): Promise<Record<string, { data?: { genres?: Array<{ description?: string }> } }> | null> {
  const url = `https://store.steampowered.com/api/appdetails?appids=${appid}`
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw new Error(`Steam Store ${response.status} — appdetails ${appid}`)
  return (await response.json()) as Record<string, { data?: { genres?: Array<{ description?: string }> } }> | null
}

export interface SteamClient {
  ownedGames(steamid: string, key: string): Promise<SteamOwnedGames | null>
  player(steamid: string, key: string): Promise<SteamPlayer | null>
  level(steamid: string, key: string): Promise<number | null>
  /** 游戏类型标签（商店详情，无需 key）；拿不到时返回空数组 */
  genres(appid: number | string): Promise<string[]>
  /** 成就进度；游戏没有成就系统时返回 null */
  achievements(steamid: string, key: string, appid: number | string): Promise<SteamGameStats | null>
}

/** 构造一个 Steam 客户端。独立成函数，便于测试注入替代实现 */
export function createSteamClient(): SteamClient {
  return {
    ownedGames: (steamid, key) =>
      get<SteamOwnedGames>("/IPlayerService/GetOwnedGames/v0001/", {
        key, steamid, format: "json", include_appinfo: 1, include_played_free_games: 1,
      }),

    player: (steamid, key) => {
      const fetched = get<{ players: SteamPlayer[] }>("/ISteamUser/GetPlayerSummaries/v0002/", {
        key, steamids: steamid, format: "json",
      })
      return fetched.then(body => body?.players?.[0] ?? null)
    },

    level: (steamid, key) =>
      get<{ player_level: number }>("/IPlayerService/GetSteamLevel/v1/", {
        key, steamid, format: "json",
      }).then(body => (typeof body?.player_level === "number" ? body.player_level : null)),

    genres: async appid => {
      const body = await store(appid)
      return body?.[String(appid)]?.data?.genres?.map(genre => genre.description ?? "").filter(Boolean) ?? []
    },

    achievements: async (steamid, key, appid) => {
      // schema 提供成就总数与每项图标的 hash（apiname → icon）
      const schema = await get<{
        availableGameStats?: { achievements?: Array<{ name: string; icon?: string }> }
      }>("/ISteamUserStats/GetSchemaForGame/v0002/", { key, appid, format: "json" })
      const schemaList = schema?.availableGameStats?.achievements ?? []
      if (!schemaList.length) return null

      const iconByKey = new Map(schemaList.map(item => [item.name, item.icon ?? ""]))

      // 玩家成就列表：apiname 与 schema.name 对齐；unlocktime 为 Unix 秒
      const stats = await get<{
        playerstats?: { achievements?: Array<{ apiname: string; name?: string; description?: string; achieved?: number; unlocktime?: number }> }
      }>("/ISteamUserStats/GetPlayerAchievements/v0001/", { key, steamid, appid, l: "en", format: "json" })

      const unlocked = (stats?.playerstats?.achievements ?? [])
        .filter(item => item.achieved)
        .map(item => ({
          id: item.apiname,
          name: item.name || item.apiname,
          description: item.description || "",
          icon: iconByKey.get(item.apiname) ?? "",
          achieved: true,
          unlocked: item.unlocktime ?? 0,
        }))
        .sort((a, b) => b.unlocked - a.unlocked)

      return { total: schemaList.length, achieved: unlocked.length, unlocked }
    },
  }
}
