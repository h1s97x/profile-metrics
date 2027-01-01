# calendar

活跃度热力图，按周列 × 星期行排布，5 级色阶。

**数据源**：`GET /users/{username}/calendar`

## 接口实际行为（实测）

与 GitHub 的贡献日历差异较大，实现时踩过：

**1. key 是 `YYYYMMDD`，无连字符**

```json
{ "20260901": { "commit_count": 3, "pr_count": 0, ... } }
```

**2. 只返回「有活动」的日期**

缺失的日期不在返回里，必须自行补零，否则热力图全是洞。

**3. 不保证覆盖整年**

`year` 参数有效，但无数据的年份返回空对象 `{}`，不能假设拿到完整一年。

**4.「有活动」≠ `commit_count > 0`**

任意字段非 0 就算有活动。`{"score":5,"commit_count":0}` 这类数据很常见，
所以同一份数据下 `commits` 与 `score` 口径得出的活跃天数可能差很多。

## 布局

格子边长在 `[5, 12]` 内按可用宽度自适应：

```
可用宽度 = width - 画布内边距(16×2) - 插件内边距(8×2) - 星期标签(24)
```

以本周为最后一列（列从周日起），超出今天的格子标记为 future 并留空。
`limit` 调小时格子会变大：

| `limit` | 周数 | 格子 | 插件高度 |
| --- | --- | --- | --- |
| `0` | 53 | 6px | 90 |
| `26` | 26 | 12px | 132 |
| `40` | 40 | 7px | 111 |

## 参数

从 `src/plugins/calendar/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_CALENDAR_LIMIT` | number | `0` | 显示的周数，0 表示按可用宽度自动填满（最多一整年）<br>≥ 0，≤ 53 |
| `metric` | `PLUGIN_CALENDAR_METRIC` | string | "commits" | 热力图统计口径（GitHub 上 pr / issues / score 无按天数据，会降级为 all）<br>可选：`commits` / `pr` / `issues` / `score` / `all` |

<!--/options-->

## 示例

默认（53 周、commits 口径）：

```yaml
settings:
  username: h1s97x
  plugins: calendar
```

半年、更大的格子、用活跃分衡量：

```yaml
settings:
  username: h1s97x
  plugins: calendar
  calendar_limit: 26
  calendar_metric: score
```

## 高度

```
插件内边距(8×2) + 月份标签(12) + 网格(7×cell + 6×gap) + 图例(14)
```

`cell` 随 `limit` 变化，因此高度在 `prepare()` 中算出后由 `height(data)` 回读。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
