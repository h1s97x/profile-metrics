# activity

一段时间的活跃概览：标题右侧给出提交 / PR / Code Review 计数，下方列出最近动过的仓库。

**数据源**：`GET /users/{username}/activities`

## 为什么不做提交时间线

`activities.commits[]` 的 `detail` **只有 `path`**（不是完整 commit 对象），
`time` 是**数字而非时间戳**，语义未定 —— 拿它排出来的「最近动态」顺序没有依据。

因此本插件只展示两样可靠的东西：

- 顶层计数：`commit_count` / `pull_request_count` / `code_review_count` / `issues_count`
- `repos[]`：近期动过的仓库，按 `create_at` 倒序

## 参数

从 `src/plugins/activity/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_ACTIVITY_LIMIT` | number | `5` | 展示的仓库数量，0 表示全部<br>≥ 0，≤ 20 |
| `description` | `PLUGIN_ACTIVITY_DESCRIPTION` | boolean | `true` | 是否显示仓库描述（关闭后行高更小） |

<!--/options-->

## 示例

```yaml
settings:
  username: h1s97x
  plugins: activity
```

## 高度

```
插件内边距(8×2) + 标题(24) + Σ(行高 + 间距 6)
```

行高：有描述 56 / 无描述 40（名称行 20 + 描述行 18 + 计数行 18，见 `src/plugins/repo-row.ts`）。

`repos` 为空或接口返回 `null` 时为 `8×2 + 24 + 提示行 24`（64）。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
