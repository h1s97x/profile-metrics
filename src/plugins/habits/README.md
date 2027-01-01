# habits

活跃量在一周七天上的分布 + 一行事实 + 最近 30 天按语言的提交分布（语言图仅 GitHub）。

**数据源**：`GET /users/{username}/calendar`（与 calendar 插件同源）
+ 可选的 `api.languageCommits()`（语言图，只有 GitHub 适配器实现）

## 为什么没有「提交时段」

上游的 habits 统计的是**几点提交**，依赖 commit 的时间戳。
CNB 的 `/activities` 里 `commits[].time` 是数字且语义未定，
拿它推时段没有依据，因此这里只做**星期分布** —— 这一项从日历就能算出来。

上游 `habits.charts` 有三张图（按小时 / 按星期 / 语言占比）：按小时那张缺逐条 commit
时间戳，做不出来；按星期这张本来就有；语言占比这张改用 GitHub 的
`commitContributionsByRepository` 补上。

## 口径

按**活跃分累计**，而不是活跃天数：
否则「周三只活跃过 2 天但每天都很猛」会被淹没在天数里。

## 事实行

图表下方一行 11px 灰字，只写从日历里算得出来的两项（不重复标题里已有的「peak 周几」）：

- `Active on N/7 weekdays` —— 有活跃量的星期数
- `Weekends X% of activity` —— 周六 + 周日占活跃量的比例

日历没有任何数据时不渲染这一行，也不占高度。

## 语言图（仅 GitHub）

`Languages · last 30 days` 小标题（右侧跟总提交数）+ 一条 8px 占比条 + 3 列图例（最多 2 行 = 6 格）。

- 数据来自 GraphQL `contributionsCollection.commitContributionsByRepository`：
  服务端已按仓库聚合提交数，这里把同一主语言的提交数相加，口径是「最近 30 天按语言的提交数」
- 按提交数倒序；前 5 种语言各占一格，其余合并成 `Other`（已存在的 `Other` 直接累加，不会出现两行）
- 没有主语言的仓库（纯配置 / 文档）归到 `Other`；颜色过白名单，缺色用 `#8b949e`
- **CNB 侧没有按语言的提交数据 → 整块不出图**，不拿仓库主语言冒充提交分布；
  接口缺席或抛错时同样降级为不出图（这张图是加分项，不让整块 habits 变成告警块）

## 参数

从 `src/plugins/habits/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

_该插件没有可配置参数。_

<!--/options-->

## 示例

```yaml
settings:
  username: h1s97x
  plugins: habits
```

## 高度

```
插件内边距(8×2) + 标题(24) + 图表(80) + 事实行(18，有数据时) + 语言图(16 + 8 + 8 + 图例行数 × 18)
```

| 场景 | 高度 |
| --- | --- |
| 无数据、无语言图 | 120 |
| 有事实行 | 138 |
| 事实行 + 2 行图例的语言图 | 206 |

事实行高度（`data.factsHeight`）与语言图几何（`data.block`）都由**插件**算好后传给片段，
片段不另算一份 —— 高度契约要求声明值与实际排版严格一致。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
