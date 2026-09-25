# steam

Steam 玩家资料与游戏时长。这是本项目**第一个第三方数据源插件** ——
不走 CNB Open API，直接请求 Steam Web API（复刻 lowlighter/metrics 的 steam 插件）。

## 数据源

需要 [Steam Web API key](https://steamcommunity.com/dev/apikey) 与 64 位账号 ID：

| 接口 | 用途 |
| --- | --- |
| `IPlayerService/GetOwnedGames/v0001` | 全部游戏 + 累计时长 + 最近游玩时间 |
| `ISteamUser/GetPlayerSummaries/v0002` | 昵称 |
| `IPlayerService/GetSteamLevel/v1` | 等级 |
| `store.steampowered.com/api/appdetails` | 游戏类型标签（无需 key，逐游戏请求） |
| `ISteamUserStats/GetSchemaForGame/v0002` | 成就总数（逐游戏请求） |
| `ISteamUserStats/GetPlayerAchievements/v0001` | 已解锁成就数（逐游戏请求） |

游戏图标取自 `media.steampowered.com`（按 `img_icon_url` 拼接），内联为 data URI。

## 区块

| 区块 | 内容 |
| --- | --- |
| `player` | 两列「图标 + 文字行」：昵称 / 等级 / 游戏数 / 总时长 |
| `most-played` | 按累计时长排序；每款游戏一块：图标 + 名称 + 类型 + 时长 / 最近游玩 + **成就进度与已解锁明细** |
| `recently-played` | 按最近游玩时间排序，块结构相同（从未玩过的游戏不出现） |

单款游戏拿不到类型或成就时**省略该行/该区**而不是报错 —— 商店详情接口偶尔 403，
不能让一个游戏的详情拖垮整块。

## 与上游的差异

版式、字段、参数默认值均已对齐上游（`games_limit`/`recent_games_limit` 默认 `1`、
`playtime_threshold` 默认 `2`、`achievements_limit` 默认 `2`）。差异只在实现质量上：

- **主题变量化**：上游把游戏名 / 元信息写成硬编码的 `#58a6ff` / `#666`，
  这里走 `--accent` / `--muted`，light / dark 双主题自动适配。
- **成就图标正确内联**：上游把 schema 返回的 hash 直接喂给 `imgb64`（会落到 1px 占位图），
  这里先拼成 `media.steampowered.com` 完整 URL 再内联。
- **不请求死数据**：上游取了 `player.avatar`、游戏 `short_description` 却从不在模板里用，
  这里直接不请求。

## 参数

从 `src/plugins/steam/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `user` | `PLUGIN_STEAM_USER` | string | "" | Steam 64 位账号 ID（steamid64） |
| `token` | `PLUGIN_STEAM_TOKEN` | string | "" | Steam Web API key（https://steamcommunity.com/dev/apikey） |
| `sections` | `PLUGIN_STEAM_SECTIONS` | array | `player,most-played,recently-played` | 启用的区块，逗号分隔<br>可选：`player` / `most-played` / `recently-played` |
| `games_ignored` | `PLUGIN_STEAM_GAMES_IGNORED` | array | `` | 忽略的游戏 App ID，如 440,620 |
| `games_limit` | `PLUGIN_STEAM_GAMES_LIMIT` | number | `1` | 常玩游戏展示上限，0 表示不展示列表<br>≥ 0，≤ 20 |
| `recent_games_limit` | `PLUGIN_STEAM_RECENT_GAMES_LIMIT` | number | `1` | 最近游玩展示上限，0 表示不展示列表<br>≥ 0，≤ 20 |
| `achievements_limit` | `PLUGIN_STEAM_ACHIEVEMENTS_LIMIT` | number | `2` | 每款游戏已解锁成就明细的展示上限，0 表示不展示明细<br>≥ 0，≤ 20 |
| `playtime_threshold` | `PLUGIN_STEAM_PLAYTIME_THRESHOLD` | number | `2` | 时长门槛（小时），低于它的游戏不展示<br>≥ 0 |
| `locale` | `PLUGIN_STEAM_LOCALE` | string | "en" | 文案语言：en / zh-CN<br>可选：`en` / `zh-CN` |

<!--/options-->

## 示例

单卡片模式：

```yaml
settings:
  username: h1s97x
  plugins: steam
  steam_user: "76561198000000000"
  steam_token: "<steam-web-api-key>"
  steam_games_limit: 6
```

多卡片模式（放进一张独立的卡）：

```yaml
settings:
  cards: general, gaming
  card_gaming_plugins: steam
  steam_user: "76561198000000000"
  steam_token: "<steam-web-api-key>"
  card_gaming_steam_sections: player, most-played
```

未配置 `steam_user` / `steam_token` 时，卡片内只渲染一行提示（不打断整张卡）。
`mock: true` 时用内置假数据离线渲染，便于无 key 调试。

## 中文文案

`locale` 参数控制卡片内文案语言：

| 值 | 效果 |
| --- | --- |
| `en`（默认） | 英文：Most played / Steam level / hours played / Last played on … |
| `zh-CN` | 中文：最常玩 / Steam 等级 / 游玩 X 小时 / 最近游玩：2026年9月22日 |

仅影响 steam 这一张卡本身（其他插件保持英文）；日期也随之本地化。
示例：

```yaml
settings:
  cards: gaming
  card_gaming_plugins: steam
  card_gaming_steam_locale: zh-CN   # 卡片级覆盖，只对 gaming 卡生效
```

## 高度

```
内边距(8×2) + 标题(24)
  + Σ (区块高度 + 间距 10)
    其中 player = 2 行 × 20 + 4 = 44
    常玩/最近 = 小节标题 20 + Σ (游戏块高 + 10)
    游戏块高  = max(图标 32,
                  名称 16 + 类型行? 14 + 时长行 14 + 最近游玩行? 14
                  + 成就进度行? 14 + 明细 × (26 + 2) + 更多行? 14)
```

类型 / 最近游玩 / 成就按「数据是否拿到」出现，块高随之变化；
默认参数下（1 + 1）总高约 318px，调大 `games_limit` 与 `achievements_limit` 会随之增高。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
