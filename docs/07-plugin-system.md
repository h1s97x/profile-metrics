# 07 · 插件体系

## 插件契约

一个插件是 `src/plugins/<name>/index.ts` 的默认导出，类型为 `Plugin<TData>`：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `name` | ✅ | 插件名，须与 `registry` 的键一致；决定参数前缀与 partial 文件名 |
| `prepare(ctx)` | ✅ | 拉取并整理数据，返回传给模板的对象 `TData` |
| `height(data)` | ✅ | 声明渲染高度（px） |
| `inputs` | — | 参数自描述（`Record<string, InputSpec>`），文档参数表由此生成 |

### `prepare` 的上下文（`PluginContext`）

| 字段 | 说明 |
| --- | --- |
| `api` | `Api` 客户端（`mock: true` 时为假数据源） |
| `config` | `PluginConfig` = `Pick<Config, "username" \| "width" \| "timeout">` |
| `utils` | `utils.ts` 全量：`formatNumber` / `formatPercent` / `formatDate` / `toDataUri` / `safeColor` / `compact` / `PLACEHOLDER` |
| `options` | 本插件参数（已按 `inputs` 解析并校验） |

> 只暴露 `PluginConfig` 子集而非完整 `Config`，测试中就无需构造 token / plugins 等无关字段。

### 模块结构

```
src/plugins/<name>/
├── index.ts     插件实现
└── README.md    文档（参数表由 npm run docs 生成，勿手改）
```

---

## `src/plugins/index.ts` —— 注册表

```typescript
9:32:src/plugins/index.ts
/** 插件注册表：新增插件在此登记，并按 PLUGIN_PLUGINS 顺序渲染 */
export const registry: Record<string, Plugin> = {
  base,
  calendar,
  pinned,
  stacks,
}

export const available: string[] = Object.keys(registry)

export function resolve(names: string[]): Plugin[] {
  const unknown = names.filter(name => !(name in registry))
  if (unknown.length) {
    throw new Error(`未知插件: ${unknown.join(", ")}（可用: ${available.join(", ")}）`)
  }
  return [...new Set(names)].map(name => registry[name])
}

/**
 * 加载全部插件（供文档生成等工具使用）。
 */
export async function loadAll(): Promise<Array<{ name: string; plugin: Plugin }>> {
  const entries = Object.entries(registry)
  return entries.map(([name, plugin]) => ({ name, plugin }))
}
```

| 导出 | 说明 |
| --- | --- |
| `registry` | 插件名 → 插件模块。键名同时决定 `PLUGIN_<NAME>_*` 参数前缀与 `partials/<name>.ejs` |
| `available` | 全部插件名，用于错误信息 |
| `resolve(names)` | 按 `PLUGIN_PLUGINS` 解析；**保序且去重**（`sections: a,a` 不会渲染两次）；未知插件抛错 |
| `loadAll()` | 返回 `{ name, plugin }[]`；当前代码中未被引用（注册表本身是静态导入，无需异步加载） |

### 执行模型

**并发拉取，按声明顺序渲染。** 插件间无数据依赖，`Promise.allSettled` 并发取数
（总耗时为最大值而非累加和）；渲染仍按 `plugins` 的声明顺序，卡片顺序不因完成快慢而抖动。

**单个插件失败不影响整体。** 失败插件被隔离，其余正常渲染；失败原因以告警块显示在卡片顶部并打印到日志。

### 高度契约

每个插件必须声明高度，累加即为总高。partial 必须显式写死高度且与 `height(data)` 一致，
否则出现空白或裁切。`tests/plugins.test.ts` 逐插件比对这两个值，改布局常量时立即失败。

---

## 内置插件一览

| 插件 | 数据源 | 高度公式（默认参数） | 默认高度 |
| --- | --- | --- | --- |
| [`base`](#base) | `GET /users/{username}` | `16 + 身份区 + (showStats ? 54 : 0)` | 203（mock，4 项元信息 + bio） |
| `achievements` | `/users/{username}` + `/calendar` + `/activities` | `16 + 24 + 行数 × 格高 + (行数 - 1) × 8`，每行 4 列，格高按输出宽度换算（480 宽下 76） | 200（8 枚，两行） |
| `activity` | `GET /users/{username}/activities` | `16 + 24 + Σ(行高 + 6)`，行高 56 / 40 | 226（mock 3 条） |
| [`calendar`](#calendar) | `GET /users/{username}/calendar` | `16 + 12 + gridHeight + 14` | 90（53 列） |
| [`contributions`](#contributions) | `GET /users/{username}/calendar` | `16 + 24 + 行数 × 24` | 136（4 项） |
| `groups` | `/users/{username}`（计数 + GitHub 侧 `group_list`），无 `group_list` 时 `/users/{username}/groups`（GitHub 为 `/orgs`） | `16 + 24 + 行数 × 26` | 64（拿不到列表时） |
| [`habits`](#habits) | `GET /users/{username}/calendar` + 可选 `api.languageCommits()` | `16 + 24 + 图表 80 + 事实行 18 + 语言图(16 + 8 + 8 + 图例行数 × 18)` | 120（无数据）/ 138（有事实行）/ 206（事实行 + 2 行图例） |
| [`people`](#people) | `GET /users/{username}/followers`、`/following` | `16 + 24 + 行数 × 24` | 136（5 人） |
| [`pinned`](#pinned) | `GET /users/{username}/pinned-repos` | `16 + 24 + Σ(行高 + 6)`，行高 56 / 40 | 226（mock 3 条带描述） |
| `repositories` | `GET /users/{username}/repos` | `16 + 24 + Σ(行高 + 6)`，行高 56 / 40 | 334（mock 5 条） |
| `score` | `GET /users/{username}/calendar` | `16 + 24 + 图表 56` | 96 |
| [`stacks`](#stacks) | `GET /users/{username}/repos` | `16 + 24 + 占比条 18 + 行数 × 26` | 292（8 项 + Other） |
| [`stars`](#stars) | `GET /users/{username}/stared-repos` | `16 + 24 + Σ(行高 + 6)`，行高 56 / 40 | 272（mock 4 个） |
| `steam` | Steam Web API | `16 + 24 + Σ(区块 + 10)`；游戏块 = max(32, 16 + 14×行数 + 成就明细) | 318（player + 1 + 1） |
| `streaks` | `GET /users/{username}/calendar` | `16 + 24 + 数字区 48` | 88 |

---

## 仓库行共用实现（`src/plugins/repo-row.ts`）

`pinned` / `repositories` / `stars` / `activity` 展示的是同一种行：字段与行高收敛在
`src/plugins/repo-row.ts`，classic 片段共用 `src/svg.ts` 的 `repoRow()`，terminal 共用 `.term-repo-*`。

| 项 | 口径 |
| --- | --- |
| 行结构 | 标题行（16px 图标 + 主色名称 + 右对齐日期）→ 描述行（单行，超宽截断）→ 计数行 |
| 行高 | 有描述 56 / 无描述 40（设计单位），行距 6；空列表给一行 24px 提示 |
| 计数行顺序 | 语言色点 + 语言名 → license → ★ → fork → issue → PR（与上游 `.infos` 一致） |
| 计数行字号 | 13px 文字 / 16px 图标 / 16px 项间距 —— 上游 480px 下的原值，片段用 `px(值, scale)` 换算回设计坐标 |
| 不造数据 | ★ / fork 恒显示（0 也画）；issue / PR 只有拿到**精确值**才画；fork 标记只有 GitHub GraphQL 给得出 |
| 补齐 | `enrichRepos(api, repos)`：可选能力，失败只告警并回退列表接口字段，插件不会变成告警块 |

---

## `base`

**用户基础信息卡**：头像、昵称、bio、公司 / 所在地 / 站点，以及 followers / following / repositories / stars / groups 统计。

数据源 `GET /users/{username}` —— 该接口一个请求就包含了所需统计。

### 参数

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `inline_avatar` | `PLUGIN_BASE_INLINE_AVATAR` | boolean | `true` | 头像转 base64 内联 |
| `sections` | `PLUGIN_BASE_SECTIONS` | array | `avatar,stats` | 启用的区块，可选 `avatar` / `stats` |

### 高度

```
height = 8×2(内边距) + 身份区 + (showStats ? 8(上边距) + 46 : 0)
身份区 = 昵称 26 + 用户名 18.2 + (bio ? 简介两行 36.4 : 0) + (元信息 ? 6 + 行数 × 20 + (行数 - 1) × 2 : 0)
         （相邻文字行之间再 +2，最后向上取整）
有头像时身份区至少 104（头像 64 + 文字列），文字行更多时按实际行高撑高
```

元信息按可用宽度**流式换行**（行高 20 = 16px 图标 + 12px 文字，项间距 12，最多 4 行）：
分行由插件算好放进 `data.metaRows`，片段只逐行渲染 —— 放得下就并排、放不下才换行，
不再固定「每行 2 项、各占一半」把长项腰斩成 `Contributed to …`。
可用宽度按 390 设计宽估算：有头像 264、无头像 342；单项本身超宽仍独占一行，由片段按 `maxWidth` 截断。

元信息里的招聘状态 / Twitter / 贡献过的仓库数来自 GitHub 的 `isHireable` / `twitterUsername` /
`repositoriesContributedTo.totalCount`；**CNB 的用户接口没有这三项**，字段缺席时插件不渲染
对应项（不猜默认值，也不把 `null` 的 `twitterUsername` 写成空串冒充「有账号」）。

| `sections` | 身份区 | 总高（mock，4 项元信息 + bio） |
| --- | --- | --- |
| `avatar,stats` | 133 | 203 |
| `avatar` | 133 | 149 |
| `stats` | 133 | 203 |
| 空 | 133 | 149 |

身份区不足 104 时（例如 GitHub 侧没有 bio、只有 joined 一项）有头像会把身份区垫到 104，
避免统计条提前压到文字上。

### 要点

- `sections` 会**去重**后再判断，`sections: avatar,avatar` 不会重复计高
- 统计项用 `public_repo_count ?? repo_count ?? 0`，并过滤非有限数
- `inline_avatar: false` 时保留原始外链地址；接口返回空时用 `""` 兜底，避免 `undefined` 进入模板
- 顺序固定（头像 → 昵称 → bio → 元信息 → 统计），但每一块可关
- 元信息拆成 `metaFields`（图标 + 文本）与 `metaRows`（按可用宽度流式换行后的分行）：classic 逐行渲染 `metaRows`，terminal 仍用单行 `meta`

### 数据结构（`BaseData`）

```typescript
74:93:src/plugins/base/index.ts
export interface BaseData {
  name: string
  login: string
  avatar: string
  bio: string
  meta: string                  // 单行文本（terminal 用）
  joined: string
  metaFields: BaseMetaField[]   // { icon, text }[]（classic 用）
  metaRows: BaseMetaField[][]   // 流式换行后的分行结果（classic 逐行渲染）
  verified: boolean
  stats: BaseStat[]        // { label, value }[]
  showAvatar: boolean
  showStats: boolean
  blockHeight: number      // 身份区（头像 + 文字）实际占位高度，partial 按它排版
  height: number
}
```

---

## `calendar`

**活跃度热力图**：按周列 × 星期行排布，5 级色阶。

数据源 `GET /users/{username}/calendar`。

### 参数

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_CALENDAR_LIMIT` | number | `0` | 显示的周数，`0` = 按可用宽度自动填满（最多 53） |
| `metric` | `PLUGIN_CALENDAR_METRIC` | string | `"commits"` | 统计口径：`commits` / `pr` / `issues` / `score` / `all` |

### 指标口径

```typescript
32:40:src/plugins/calendar/index.ts
/** 各指标取值方式。all 为各类活跃之和 */
const METRICS: Record<string, (d: CalendarEntry) => number> = {
  commits: d => d.commit_count ?? 0,
  pr: d => d.pr_count ?? 0,
  issues: d => d.issues_count ?? 0,
  score: d => d.score ?? 0,
  all: d => (d.commit_count ?? 0) + (d.pr_count ?? 0) + (d.issues_count ?? 0)
    + (d.valid_pr_count ?? 0) + (d.valid_cr_count ?? 0),
}
```

色阶 5 级，阈值 `LEVELS = [0, 1, 3, 6, 11]`（与 GitHub 贡献图观感一致）。

### 布局与高度

```
可用宽度 = width - 画布内边距(16×2) - 插件内边距(8×2) - 星期标签(24)
fitColumns = floor(可用宽度 / (5 + 1))        // 按最小格子估算
columns    = limit > 0 ? min(limit, fitColumns) : min(53, fitColumns)
cell       = clamp(floor(可用宽度 / columns) - 1, 5, 12)
gridHeight = 7 × cell + 6 × gap(1)
height     = 8×2 + 12(月份行) + gridHeight + 14(图例)
```

以本周为最后一列（列从周日起），超出今天的格子标记 `future` 并留空。

| `limit` | 列数 | 高度 |
| --- | --- | --- |
| `0`（默认） | 53 | 90 |
| `26` | 26 | 132 |
| `40` | 40 | 111 |

### 要点

- 接口 key 归一为 `YYYYMMDD`（`normalizeKey` 去掉所有非数字，兼容 `YYYY-MM-DD`）
- `buildGrid` 先按 `commits` 建结构，再按选定 `metric` 重新取值 —— **建网格与取指标解耦**
- 缺失日期天然补零（网格是连续生成的，取不到就是 0），不会出现「全是洞」
- 接口返回 `{}`（历史年份）时不报错
- 月份标签在片段里**去重叠**：跨年那周 Dec / Jan 挤在相邻两列时，被挤在前面的那个月让位给后面更完整的月份（至少留 4px 间距）；越出右边界的标签不画。只决定画哪些标签，行高不变，插件声明的高度不受影响

### 数据结构（`CalendarData`）

```typescript
62:75:src/plugins/calendar/index.ts
export interface CalendarData {
  grid: CalendarGrid      // CalendarCell[][]，列 × 7
  cell: number
  gap: number
  columns: number
  weekdays: string[]      // ["", "Mon", "", "Wed", "", "Fri", ""]
  months: MonthLabel[]    // { column, text }
  todayKey: string
  total: number
  activeDays: number
  metric: string
  gridHeight: number
  height: number
}
```

---

## `people`

**关系链**：粉丝 / 关注 / 互关数量，并列出具体的用户（昵称 + `@username`，互关带 `mutual` 标签）。

数据源 `GET /users/{username}/followers` 与 `/following`，计数另取 `GET /users/{username}`。

接口只返回 `nickname` / `username` / `is_following` / `freeze` 四个字段，**不含 avatar**，
因此是文本列表而非头像墙 —— 后者需要对每个用户再请求一次用户接口（N+1）。

### 参数

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_PEOPLE_LIMIT` | number | `5` | 展示的用户数，0 表示不展示列表 |
| `source` | `PLUGIN_PEOPLE_SOURCE` | array | `mutual,followers` | 列表来源与顺序，可选 `mutual` / `followers` / `following` |

### 要点

- 计数取用户接口的 `follower_count` / `follow_count`，**不用列表长度**：关系接口只拉第一页，粉丝过百时长度 ≠ 总数
- 互关 = 关注集合 ∩ 粉丝集合，不看 `is_following`（该字段在两个列表里语义不对称）
- 用户接口失败时回退为列表长度，不让整个插件因为缺一个 scope 就消失
- 列表为空（`limit: 0` 或无关注关系）时渲染一行提示，高度 20

### 数据结构（`PeopleData`）

```typescript
34:40:src/plugins/people/index.ts
export interface PeopleData {
  rows: PeopleRow[]  // { name, login, mutual }
  followers: number
  following: number
  mutual: number
  height: number
}
```

## `contributions`

**贡献构成**：把一年的活跃拆成提交 / PR / Code Review / Issue 四类计数，色条展示各項占比。

数据源 `GET /users/{username}/calendar`，与 `calendar` 同源 —— 同一个接口，热力图看分布，本插件看总量。

### 参数

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `year` | `PLUGIN_CONTRIBUTIONS_YEAR` | number | `0` | 统计年份，0 表示当前年份 |
| `items` | `PLUGIN_CONTRIBUTIONS_ITEMS` | array | `commits,pull_requests,code_reviews,issues` | 展示项，顺序即展示顺序，可选 `score` |

### 要点

- 取 `valid_pr_count` / `valid_cr_count` 而非 `pr_count` / `cr_count`：后者含未通过校验的记录，与平台活跃分口径不一致
- `score` 是浮点累计，展示前 `Math.round`；占比的分母仍是原始值
- 请求带 `year` 只是优化，**不依赖它**：拿到数据后按 key 的年份前缀再过滤一次，因为不传 `year` 时接口返回哪一年没有保证
- 活跃天数与勾选的 `items` 无关，口径是「任意字段非 0」，与 `calendar` 一致

### 数据结构（`ContributionsData`）

```typescript
export interface ContributionsData {
  items: ContributionRow[]  // { key, label, value, display, percent, color }
  year: number
  activeDays: number
  height: number
}
```

---

## `people`

**关系链**：粉丝 / 关注 / 互关数量，并列出具体的用户（昵称 + `@username`，互关带 `mutual` 标签）。

数据源 `GET /users/{username}/followers` 与 `/following`，计数另取 `GET /users/{username}`。

接口只返回 `nickname` / `username` / `is_following` / `freeze` 四个字段，**不含 avatar**，
因此是文本列表而非头像墙 —— 后者需要对每个用户再请求一次用户接口（N+1）。

### 参数

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_PEOPLE_LIMIT` | number | `5` | 展示的用户数，0 表示不展示列表 |
| `source` | `PLUGIN_PEOPLE_SOURCE` | array | `mutual,followers` | 列表来源与顺序，可选 `mutual` / `followers` / `following` |

### 要点

- 计数取用户接口的 `follower_count` / `follow_count`，**不用列表长度**：关系接口只拉第一页，粉丝过百时长度 ≠ 总数
- 互关 = 关注集合 ∩ 粉丝集合，不看 `is_following`（该字段在两个列表里语义不对称）
- 用户接口失败时回退为列表长度，不让整个插件因为缺一个 scope 就消失
- 列表为空（`limit: 0` 或无关注关系）时渲染一行提示，高度 20

### 数据结构（`PeopleData`）

```typescript
export interface PeopleData {
  rows: PeopleRow[]  // { name, login, mutual }
  followers: number
  following: number
  mutual: number
  height: number
}
```

---

## `habits`

**活跃习惯卡**：星期分布柱形图 + 一行事实 + 最近 30 天按语言的提交分布（语言图仅 GitHub）。

数据源 `GET /users/{username}/calendar`（星期分布、事实行）+ 可选 `api.languageCommits()`（语言图）。

### 口径

- 星期分布按**活跃量累计**（不是活跃天数）；活跃量按数据源能力选：CNB 用平台活跃分，GitHub 用每日总贡献数
- 事实行只写从日历算得出来的两项：`Active on N/7 weekdays`、`Weekends X% of activity`；无数据时不渲染、不占高度
- 语言图来自 GraphQL `commitContributionsByRepository`，口径是「最近 30 天按语言的提交数」：
  前 5 种语言各占一格，其余并入 `Other`，没有主语言的仓库也归 `Other`
- **上游那张「按小时」的图做不出来**：需要逐条 commit 时间戳，CNB 的 `commits[].time` 语义未定，不拿它推时段

### 高度

```
16 + 24 + 图表 80 + 事实行 18（有数据时）+ 语言图(16 + 8 + 8 + 图例行数 × 18)
```

无数据 120 / 有事实行 138 / 事实行 + 2 行图例 206。事实行高度与语言图几何由**插件**算好放进
`data.factsHeight` / `data.block`、片段只取用 —— 与 `achievements` 的 `data.cell` 同一个理由：
高度契约要求声明值与实际排版严格一致。

### 降级

`api.languageCommits` 缺席（CNB / mock）或抛错时**整块不出语言图**：不拿仓库主语言冒充提交分布，
也不让整块 habits 变成告警块。

---

## `pinned`

**置顶仓库**：展示用户手动置顶的仓库，含描述、语言、许可证与 star / fork 数。

数据源 `GET /users/{username}/pinned-repos`。

### 参数

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_PINNED_LIMIT` | number | `3` | 展示数量，`0` 表示全部（上限 20） |
| `description` | `PLUGIN_PINNED_DESCRIPTION` | boolean | `true` | 是否显示描述（关闭后行高更小） |

### 高度

```
height = 8×2(内边距) + 24(标题) + Σ(行高 + 6)
行高   = 有描述 56 / 无描述 40
无仓库时：8×2 + 24 + 24(提示行) = 64
```

### 要点

- **不做重排**：置顶顺序是用户手动安排的意图，按 star 数重排会覆盖掉它
- 默认 `limit` 只有 3（实测置顶数量通常很少）
- 描述可能很长（实测 100+ 字），渲染时按单行截断 —— 高度契约要求行高固定，不能让内容撑高
- 计数行六项（语言色点 / license / ★ / fork / issue / PR）按上游 `.infos` 顺序排；issue / PR 只在拿到精确值时画
- 语言色经 `utils.safeColor` 白名单校验后才传给模板

### 数据结构（`PinnedData`）

```typescript
24:30:src/plugins/pinned/index.ts
export interface PinnedData {
  repos: RepoRow[]   // 仓库行共用结构，见 src/plugins/repo-row.ts
  total: number
  shown: number
  description: boolean
  height: number
}
```

---

## `stacks`

**技术栈分布**：按仓库数统计使用的语言，一条整体占比条 + 「圆点 / 名称 / 占比」明细行展示
（版式照上游 lowlighter/metrics 的 languages：8px 高的圆角占比条 + 明细行）。

数据源 `GET /users/{username}/repos`（分页，最多扫描 300 个）。

> **为什么不叫 `languages`**：`languages` 通常指**代码字节数占比**。CNB 只提供主 / 次语言的
> 名称与颜色，没有字节数也没有 Linguist 类接口，算不出该口径。本插件统计**仓库数分布**，
> 回答的是「我主要在哪些技术栈上工作」，而非「我写了多少代码」。

### 参数

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_STACKS_LIMIT` | number | `8` | 展示数量，`0` 表示全部（上限 20，超出合并为 Other） |
| `include_second` | `PLUGIN_STACKS_INCLUDE_SECOND` | boolean | `true` | 是否按半权重计入次语言 |

### 统计口径

| 来源 | 权重 |
| --- | --- |
| 主语言 `languages` | `1` |
| 次语言 `second_languages` | `0.5` |

排序：权重降序，权重相同按名称 `localeCompare`。超出 `limit` 的部分合并为 `Other`，
避免「显示 8 条但实际有 13 种」的误导。

### 高度

```
height = 8×2(内边距) + 24(标题) + 占比条 18(8 + 间距 10，有数据时) + 行数 × (24 + 2)
行数   = min(语言种类数, limit)，有溢出时 +1（Other 行）
```

### 要点

- 空语言名（空仓库）被 `add()` 的 `if (!name) return` 过滤
- 颜色直接取自接口返回的官方语言色，无需维护色表
- `/repos` 返回「用户可见仓库」，数量大于用户详情里的 `public_repo_count`，卡片显示的是扫描数

### 数据结构（`StacksData`）

```typescript
41:46:src/plugins/stacks/index.ts
export interface StacksData {
  stacks: StackRow[]   // { name, weight, color, count, percent }
  total: number
  scanned: number
  height: number
}
```

---

## `stars`

**Star 过的仓库**：每行 `owner/name` + 语言 + ★ 数。

数据源 `GET /users/{username}/stared-repos`，与 `/repos`、`/pinned-repos` **同构**，
额外带 `stared` / `star_time` / `access`。

### 参数

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_STARS_LIMIT` | number | `5` | 展示的仓库数，0 表示不展示列表 |
| `sort` | `PLUGIN_STARS_SORT` | string | `recent` | `recent` 按 Star 时间倒序，`stars` 按 Star 数倒序 |

### 要点

- 展示用 **`path` 而非 `name`**：Star 的仓库 owner 通常是别人，只显示仓库名会丢掉归属
  （`pinned` 用 `name` 是因为那里 owner 必然是自己）
- `star_time` **不保证存在**，缺该字段的仓库排在最后而非被丢弃
- 接口不保证返回顺序与时间一致，所以 `recent` 自己排一遍
- 语言颜色要插进 `style` 属性，过 `utils.safeColor` 白名单

### 数据结构（`StarsData`）

```typescript
20:26:src/plugins/stars/index.ts
export interface StarsData {
  repos: RepoRow[]  // label 用 path（owner/name），与 pinned 的 name 区分
  total: number
  shown: number
  description: boolean
  height: number
}
```

---

## 新增插件检查清单

1. 建 `src/plugins/<name>/`，含 `index.ts` 与 `README.md`
2. 在 `src/plugins/index.ts` 的 `registry` 注册（键名 = 插件名）
3. 为每个模板建 `src/templates/<template>/partials/<name>.ejs`
4. 在插件 README 放入 `<!--options-->` / `<!--/options-->` 标记，然后 `npm run docs`
5. 在 `src/plugins/README.md` 的插件表登记
6. 在 `tests/plugins.test.ts` 补用例：取数逻辑、边界（空数据 / 非法参数）、partial 是否存在

> 高度相关的两个注意事项：
> 1. partial 必须显式声明高度（classic 根元素 `data-height="N"`、terminal `style="height:Npx"`），且 N 与 `height(data)` 一致
> 2. 宽度也要自行把控 —— 可用宽度为 `innerWidth`（默认 `width - 32`，画布左右内边距各 16）

## 相关文档

- [模板体系](./08-templates.md)
- [整体架构（执行模型 / 高度契约）](./02-architecture.md)
- [数据层](./05-data-layer.md)
