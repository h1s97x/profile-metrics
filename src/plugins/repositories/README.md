# repositories

最近更新的仓库列表：色点 + 仓库名 + 语言 + Star 数 + 更新时间。

**数据源**：`GET /users/{username}/repos`

## 与 pinned / stars 的区别

`pinned` 与 `stars` 是「用户挑出来的」，本插件按更新时间（或 Star 数）
展现用户**实际在维护什么**，回答的是：

> 我最近在做什么？

## 排序

| `sort` | 口径 |
| --- | --- |
| `recent`（默认） | 接口已按 `last_updated_at` 倒序返回，**不再二次排序** |
| `stars` | 按 `star_count` 倒序 |

`limit` 为 0 表示不截断。

## 参数

从 `src/plugins/repositories/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_REPOSITORIES_LIMIT` | number | `5` | 展示的仓库数量，0 表示全部<br>≥ 0，≤ 20 |
| `sort` | `PLUGIN_REPOSITORIES_SORT` | string | "recent" | 排序方式<br>可选：`recent` / `stars` |
| `description` | `PLUGIN_REPOSITORIES_DESCRIPTION` | boolean | `true` | 是否显示仓库描述（关闭后行高更小） |

<!--/options-->

## 示例

```yaml
settings:
  username: h1s97x
  plugins: repositories
```

按 Star 数取前 3 个：

```yaml
settings:
  username: h1s97x
  plugins: repositories
  repositories_limit: 3
  repositories_sort: stars
```

## 高度

```
插件内边距(8×2) + 标题(24) + Σ(行高 + 间距 6)
```

行高：有描述 56 / 无描述 40（名称行 20 + 描述行 18 + 计数行 18，见 `src/plugins/repo-row.ts`）。

无仓库时为 `8×2 + 24 + 提示行 24`（64）。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
