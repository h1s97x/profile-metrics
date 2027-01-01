# pinned

置顶仓库：展示用户在 CNB 上手动置顶的仓库，含描述、语言、开源许可与 star / fork 数。

**数据源**：`GET /users/{username}/pinned-repos`

## 与 stacks 的区别

两者都是列表，但回答的问题不同：

| 插件 | 回答的问题 | 统计方式 |
| --- | --- | --- |
| `pinned` | 我**想让人看到**哪几个项目？ | 用户手动置顶，原样展示 |
| `stacks` | 我主要在哪些技术栈上工作？ | 按仓库数加权统计 |

因此 `pinned` **不做重排** —— 置顶顺序是用户手动安排的意图，按 star 数排序会把它覆盖掉。
数量通常很少（实测某账号仅 1 个），所以默认 `limit` 只有 3。

## 接口实际行为（实测）

与 `/repos`、`/stared-repos` 返回**同构**的仓库对象，额外带状态字段：

```json
{
  "name": "sduthesis",
  "description": "山东大学毕业论文 LaTeX 模板…",
  "license": "LPPL-1.3c",
  "star_count": 3,
  "fork_count": 0,
  "open_issue_count": 2,
  "languages": { "language": "TeX", "color": "#3D6117" },
  "access": "Owner",
  "pinned": true,
  "pinned_time": "2026-08-05T12:38:18Z"
}
```

注意两点：

- **swagger 声明的 `language` 字段不存在**，真实结构仍是 `languages` 对象
  （与 `/repos` 一致，见 [stacks](../stacks/README.md#接口实际行为实测)）
- 描述可能很长（实测有 100+ 字的），渲染时按单行截断 ——
  高度契约要求行高固定，不能让内容撑高

语言色会插进 `style` 属性，因此经 `utils.safeColor` 白名单校验后才传给模板。

## 参数

从 `src/plugins/pinned/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_PINNED_LIMIT` | number | `3` | 展示的置顶仓库数量，0 表示全部<br>≥ 0，≤ 20 |
| `description` | `PLUGIN_PINNED_DESCRIPTION` | boolean | `true` | 是否显示仓库描述（关闭后行高更小） |

<!--/options-->

## 示例

默认（最多 3 个）：

```yaml
settings:
  username: h1s97x
  plugins: pinned
```

全部置顶仓库，且不显示描述（卡片更紧凑）：

```yaml
settings:
  username: h1s97x
  plugins: pinned
  pinned_limit: 0
  pinned_description: false
```

## 高度

```
插件内边距(8×2) + 标题(24) + Σ(行高 + 间距 6)
```

行高按**该行实际有没有描述**定（不是按参数一刀切）：

| 描述 | 行高 | 说明 |
| --- | --- | --- |
| 有 | 56 | 名称行 20 + 描述行 18 + 计数行 18 |
| 无 | 40 | 名称行 20 + 计数行 18 + 余量 2 |

无置顶仓库时改为展示一行提示，固定 24px（合计 64）。

计数行按上游 `.infos` 的顺序排：语言色点 + 语言名 → license → ★ → fork → issue → PR。
star / fork 恒显示（0 也画，与上游一致）；issue / PR 只有拿到**精确值**才画，拿不到就不占位；
fork 仓库的标题行图标换成 fork（`isFork` 只有 GitHub GraphQL 给得出，CNB 恒为普通仓库图标）。
四个仓库行插件（pinned / repositories / stars / activity）共用 `src/plugins/repo-row.ts`。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
