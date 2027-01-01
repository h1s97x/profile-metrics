# base

用户基础信息卡：头像、昵称、bio、所在地 / 公司 / 站点，以及关注数、仓库数、Star 数等统计。

**数据源**：`GET /users/{username}`

CNB 的 `/users/{username}` 一个接口就包含了所需统计，因此本插件只需一次请求。

## 渲染内容

| 区块 | 内容 |
| --- | --- |
| 头像 | 96×96，默认转 base64 内联 |
| 姓名 | `nickname`，无则回退 `username`；`verified` 时显示徽章 |
| 用户名 | `@username` |
| bio | `bio` 字段，最多 2 行，超出省略 |
| 元信息 | 公司 / 所在地 / 站点 / 招聘状态 / Twitter / 贡献过的仓库数 / 加入时间，按「图标 + 文本」**流式排版**：放得下就并排、放不下换行，最多 4 行 |
| 统计 | followers / following / repositories / stars / groups |

统计项取自 `follower_count`、`follow_count`、`public_repo_count`（无则 `repo_count`）、
`stars_count`、`group_count`。

## 元信息里的三项 GitHub 专属字段

| 字段 | 来源 | 渲染成 |
| --- | --- | --- |
| `hireable` | GraphQL `isHireable` | `Available for hire` |
| `twitter` | GraphQL `twitterUsername` | `@handle` |
| `contributed_repo_count` | GraphQL `repositoriesContributedTo.totalCount` | `Contributed to N repositories` |

**CNB 的用户接口没有这三项** —— 字段缺席时本插件不渲染对应项：不猜默认值，
也不把 `null` 的 `twitterUsername` 写成空串冒充「有账号」。

元信息按可用宽度**流式换行**（行高 20 = 16px 图标 + 12px 文字，项间距 12，最多 4 行）：
分行由插件算好放进 `data.metaRows`，片段只逐行渲染。放得下就并排、放不下才换行 ——
固定「每行 2 项、各占一半」会把长项腰斩成 `Contributed to …`，把最有用的数字丢掉。

可用宽度按 390 设计宽估算：有头像时 264（390 − 16×2 − 8 − (8 + 64 + 14)），无头像时 342。
单项本身超宽仍独占一行，由片段按 `maxWidth` 截断；超过 4 行的尾部项丢弃（保前几项）。

## 关于头像内联

`inline_avatar` 默认开启，头像会以 base64 内联进 SVG，好处是图片自包含、不依赖外链。
失败时会回退到灰底占位图 —— 例如站点返回的是 HTML 登录页（`content-type` 非 `image/*`），
历史上就因此误把 190KB 的 HTML 内联进产物。

关闭后保留外链地址，产物更小，但依赖外链可访问。

## 参数

从 `src/plugins/base/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `inline_avatar` | `PLUGIN_BASE_INLINE_AVATAR` | boolean | `true` | 头像转 base64 内联，避免跨域与外链失效 |
| `sections` | `PLUGIN_BASE_SECTIONS` | array | `avatar,stats` | 启用的区块，逗号分隔；关闭 stats 后只展示身份信息<br>可选：`avatar` / `stats` |

<!--/options-->

## 区块

区块的启用项由插件内的 `sections` 参数控制：

- **顺序固定**：头像 → 昵称 → bio → 统计。顺序本身不是需要配置的维度（插件只有 4 个）。
- **每一块可关**：只想要身份信息、不想要那 5 个统计数字时，用 `sections: avatar`。

关闭 `avatar` 后不再有左侧留白，布局改为纯文本（`.base-identity`）。

> `sections` 留空会回落默认值 `avatar,stats`，与其余参数一致（空值 = 未配置）。
> 想「两个区块都不要」无法通过留空表达 —— 那种极简卡片更适合做成独立插件。

## 示例

```yaml
settings:
  username: h1s97x
  plugins: base
```

只展示身份信息（不要统计数字）：

```yaml
settings:
  username: h1s97x
  plugins: base
  base_sections: avatar
```

保留外链头像（更小体积）：

```yaml
settings:
  username: h1s97x
  plugins: base
  base_inline_avatar: false
```

## 高度

```
插件内边距(8×2) + 身份区 + 统计区(上边距 8 + 高度 46)
```

身份区 = 昵称 26 + 用户名 18.2 + (bio ? 简介两行 36.4 : 0) + (元信息 ? 6 + 行数 × 20 + (行数 - 1) × 2 : 0)
（相邻文字行之间再 +2，最后向上取整）；有头像时身份区至少 104（头像 64 + 文字列）。

| `sections` | 身份区 | 总高（mock，4 项元信息 + bio） |
| --- | --- | --- |
| `avatar,stats` | 133 | 203 |
| `avatar` | 133 | 149 |
| `stats` | 133 | 203 |
| 空 | 133 | 149 |

元信息每多一行，身份区再 +22（行高 20 + 行距 2）；文字行更多时按实际行高撑高，
宁可留白也不裁切。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
