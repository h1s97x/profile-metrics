# stars

我 Star 过的仓库。

**数据源**：`GET /users/{username}/stared-repos`（第 1 页）。

## 用一个字段说明设计

与 `/repos`、`/pinned-repos` **同构**，额外带 `stared` / `star_time` / `access`。

展示用 **`path` 而不是 `name`**：Star 的仓库 owner 通常不是自己，只显示仓库名会丢掉归属
（`pinned` 用 `name` 是因为那里 owner 必然是自己）。mock 数据刻意把 owner 设成
`upstream-N`、`access` 设成 `"Unknown"`，就是为了不失真。

## 参数

从 `src/plugins/stars/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_STARS_LIMIT` | number | `5` | 展示的仓库数，0 表示不展示列表<br>≥ 0，≤ 50 |
| `sort` | `PLUGIN_STARS_SORT` | string | "recent" | 排序方式：recent 按 Star 时间倒序，stars 按 Star 数倒序<br>可选：`recent` / `stars` |
| `description` | `PLUGIN_STARS_DESCRIPTION` | boolean | `true` | 是否显示仓库描述（关闭后行高更小） |

<!--/options-->

## 示例

```yaml
settings:
  username: h1s97x
  plugins: stars
  stars_limit: 8
  stars_sort: stars
```

## 实测要点

- `star_time` **不保证存在**：接口缺字段时该仓库排在最后，而不是被丢弃
- `recent` 依赖接口给出的 `star_time`，接口本身不保证返回顺序与时间一致，因此插件自己排一遍
- 语言取自 `languages` 对象（不是 swagger 声明的 `language` 字段），颜色会插进 `style` 属性，
  因此必须过 `utils.safeColor` 白名单

## 高度

```
插件内边距(8×2) + 标题(24) + Σ(行高 + 间距 6)
```

行高：有描述 56 / 无描述 40（名称行 20 + 描述行 18 + 计数行 18，见 `src/plugins/repo-row.ts`）。

列表为空（`limit: 0` 或确实没 Star 任何仓库）时渲染一行提示，高度 `24`（合计 64）。

## 相关

- [插件总览](../README.md)
- [pinned](../pinned/README.md) —— 同样是仓库列表，用 `name` 且带描述
