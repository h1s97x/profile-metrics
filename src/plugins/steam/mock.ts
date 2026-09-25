/**
 * Steam 假数据。
 *
 * 与 CNB 的 `src/mock.ts` 职责相同，只是数据源是 Steam ——
 * `PLUGIN_MOCK=true` 时插件用它离线渲染，不需要 Steam API key。
 * 数据刻意「真实感」：一个玩家 + 若干游戏 + 分级时长 + 类型/成就明细，
 * 便于一眼看出 most-played / recently-played 的排序与版式。
 */

import type { SteamAchievement, SteamGameStats, SteamOwnedGames, SteamPlayer } from "./client.ts"

export const MOCK_PLAYER: SteamPlayer = {
  personaname: "cnb-gamer",
  timecreated: 1_400_000_000,
}

export const MOCK_LEVEL = 42

export const MOCK_OWNED_GAMES: SteamOwnedGames = {
  game_count: 6,
  games: [
    { appid: 730, name: "Counter-Strike 2", playtime_forever: 60 * 420, rtime_last_played: recent(1) },
    { appid: 570, name: "Dota 2", playtime_forever: 60 * 310, rtime_last_played: recent(3) },
    { appid: 440, name: "Team Fortress 2", playtime_forever: 60 * 180, rtime_last_played: recent(2) },
    { appid: 1085660, name: "Destiny 2", playtime_forever: 60 * 96, rtime_last_played: recent(10) },
    { appid: 271590, name: "Grand Theft Auto V", playtime_forever: 60 * 75, rtime_last_played: recent(30) },
    { appid: 292030, name: "The Witcher 3", playtime_forever: 60 * 58, rtime_last_played: recent(60) },
  ],
}

export const MOCK_GENRES: Record<number, string[]> = {
  730: ["Action", "Free to Play"],
  570: ["Action", "Strategy", "Free to Play"],
  440: ["Action", "Free to Play"],
  1085660: ["Action", "FPS", "Free to Play"],
  271590: ["Action", "Adventure"],
  292030: ["RPG"],
}

/** 距现在 offset 天的 Unix 秒 */
function recent(daysAgo: number): number {
  return Math.floor(Date.now() / 1000) - daysAgo * 86_400
}

/** 造一条已解锁成就（icon 走本地生成器，不发网络请求） */
const unlocked = (id: string, name: string, description: string, daysAgo: number): SteamAchievement => ({
  id, name, description, icon: "", achieved: true, unlocked: recent(daysAgo),
})

/** 成就进度按 appid 给定；真实模式由 GetSchemaForGame + GetPlayerAchievements 计算 */
export const MOCK_ACHIEVEMENTS: Record<number, SteamGameStats> = {
  730: { total: 1, achieved: 0, unlocked: [] },
  570: {
    total: 257, achieved: 43, unlocked: [
      unlocked("achievement_001", "Reach level 100", "Reach account level 100.", 2),
      unlocked("achievement_002", "First blood", "Get your first kill.", 8),
      unlocked("achievement_003", "Warlord", "Win 100 ranked matches.", 30),
    ],
  },
  440: {
    total: 520, achieved: 1, unlocked: [
      unlocked("achievement_001", "Head of the class", "Play a complete round with every class.", 14),
    ],
  },
  1085660: {
    total: 27, achieved: 3, unlocked: [
      unlocked("achievement_001", "Long and Winding Road", "Reach level 20.", 5),
      unlocked("achievement_002", "Show Me What You Got", "Complete a Strike.", 12),
      unlocked("achievement_003", "The People's Hero", "Complete a Heroic public event.", 21),
    ],
  },
  271590: {
    total: 81, achieved: 12, unlocked: [
      unlocked("achievement_001", "Welcome to Los Santos", "Complete the first mission.", 40),
      unlocked("achievement_002", "A Friendship Resurrected", "Reunite with an old friend.", 41),
      unlocked("achievement_003", "Off the Plane", "Survive the opening heist.", 42),
    ],
  },
  292030: {
    total: 78, achieved: 34, unlocked: [
      unlocked("achievement_001", "Lilac and Gooseberries", "Find Yennefer.", 60),
      unlocked("achievement_002", "Family Counselor", "Resolve the Baron's story.", 61),
      unlocked("achievement_003", "A Friend in Need", "Find and free Dandelion.", 62),
    ],
  },
}

/** 一组 Steam 风格的游戏图标底色（按 seed 轮转，离线生成，不发网络请求） */
const ICON_COLORS = ["#66c0f4", "#2a475e", "#4c6b22", "#beee11", "#c7d5e0", "#7a5c3e"]

/**
 * 离线生成 32×32 游戏图标 data URI：圆角方块 + 首字母。
 * mock 模式不该发网络请求（这是 mock 的设计前提），因此图标也用 SVG 现场拼，
 * 而不是像真实模式那样去 media.steampowered.com 拉取。
 */
export function mockGameIcon(name: string, seed: number): string {
  const color = ICON_COLORS[seed % ICON_COLORS.length]
  const letter = (name.trim()[0] ?? "?").toUpperCase()
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">`
    + `<rect width="32" height="32" rx="7" fill="${color}"/>`
    + `<text x="16" y="22" font-family="Arial, sans-serif" font-size="18" font-weight="700" fill="#ffffff" text-anchor="middle">${letter}</text>`
    + `</svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`
}

/** 离线生成 22×22 成就图标 data URI：金色奖杯 */
export function mockAchievementIcon(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22">`
    + `<rect width="22" height="22" rx="5" fill="#3d3522"/>`
    + `<path d="M6 4h10v3a5 5 0 0 1-10 0z" fill="#c9a227"/>`
    + `<path d="M6 5H3v1a4 4 0 0 0 3 3.9M16 5h3v1a4 4 0 0 1-3 3.9M11 12v3m-2.5 0h5M9 17h4" stroke="#c9a227" stroke-width="1.4" fill="none" stroke-linecap="round"/>`
    + `</svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`
}
