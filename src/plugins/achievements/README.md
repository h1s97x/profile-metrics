# achievements

成就徽章墙：把已有计数换算成一组阈值，达成即点亮一枚徽章。

**数据源**：`GET /users/{username}` + `/calendar` + `/activities`

## 为什么不需要新接口

CNB 没有成就系统，这套徽章是**从已有计数推出来**的，
本质上是对同一份数据的另一种视图 —— 与上游 achievements 插件同理。

每个目标只出**已达成的最高档**一枚徽章，而不是四档全出：
8 个目标 × 4 档 = 32 枚，卡片会变成一堵墙，反而看不出哪档是真的。

## 档位

| 目标 | 依据 | 档位 |
| --- | --- | --- |
| Repositories | `repo_count` | 1 / 10 / 50 / 100 |
| Stars | `stars_count` | 1 / 10 / 100 / 1000 |
| Followers | `follower_count` | 1 / 10 / 100 / 1000 |
| Commits | `activities.commit_count` | 10 / 100 / 1000 / 5000 |
| Reviews | `activities.code_review_count` | 1 / 10 / 100 / 500 |
| Pull requests（徽章名写作 `PRs`） | `activities.pull_request_count` | 1 / 10 / 100 / 500 |
| Active days | 日历活跃天数 | 10 / 50 / 200 / 365 |
| Day streak | 日历最长连续 | 3 / 7 / 30 / 100 |

已达成在前，同档位里按稀有度（档位下标）倒序。
`locked: true` 时把尚未达成的下一档也画出来（压暗显示）。

## 档位名

每枚徽章在名称上方多一行**档位名**（对齐上游 lowlighter/metrics 的 `prefix`），
档位字母按「已达成的最高档在 `tiers` 里的下标」取：

| 档位 | 档位名 | 配色（档位名行） |
| --- | --- | --- |
| 第 1 档 | （无） | `#2088FF` |
| 第 2 档 | `Great` | `#7D6CFF` |
| 第 3 档 | `Super` | `#B59151` |
| 第 4 档 | `Master` | `#EB355E` |
| 未达成 | （无） | `#7A7A7A` |

名称行是「档位阈值 + 单位」（`100 followers`，阈值走 `formatNumber`，1000 → `1k`），
计数胶囊里是**当前实际数值**（`128`）—— 两者与档位名、进度环一起构成一格四样信息。
名称用 12px 而不是上游的 14px：我们的名称带阈值，比上游的单词成就名长，14px 在 4 列格宽下会被截断。

## 参数

从 `src/plugins/achievements/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_ACHIEVEMENTS_LIMIT` | number | `8` | 展示的徽章数量，0 表示全部<br>≥ 0，≤ 24 |
| `locked` | `PLUGIN_ACHIEVEMENTS_LOCKED` | boolean | `false` | 是否一并展示尚未达成的下一档 |

<!--/options-->

## 示例

```yaml
settings:
  username: h1s97x
  plugins: achievements
```

连未达成的目标一起展示：

```yaml
settings:
  username: h1s97x
  plugins: achievements
  achievements_locked: true
```

## 高度

```
插件内边距(8×2) + 标题(24) + 行数 × 格高 + (行数 - 1) × 间距 8
```

每行 4 列，行数 = `ceil(徽章数 / 4)`；一枚都没有时为 `8×2 + 24 + 提示行 24`（64）。

格高按**输出宽度**换算（上游 compact 成就格是 480px 下的绝对像素，插件用 `outputPx` 折回设计坐标系）：

```
档位名行 13 + 名称行 15 + 间距 2 + 成就环 44 + 间距 1 + 计数胶囊(10 + 6)
```

默认 480 宽下格高 **76**（设计单位，≈ 94 输出像素），390 宽下 91。
几何由插件算好放进 `data.cell`，classic 片段直接取用 —— 高度契约要求「声明的高度」与
「片段排出来的版」严格一致，两处各算一份必然对不齐。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
