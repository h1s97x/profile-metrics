# base

用户基础信息卡：头像、昵称、bio、所在地 / 公司 / 站点，以及关注数、仓库数、Star 数等统计。

**数据源**：`GET /users/{username}`

上游 lowlighter/metrics 的 `base` 需要多次 GraphQL 查询才能凑齐这些数据
（历史上它是 web 实例仅有的内容，与插件处理方式不同）。
CNB 的 `/users/{username}` 一个接口就包含了所需统计，因此本插件只需一次请求。

## 渲染内容

| 区块 | 内容 |
| --- | --- |
| 头像 | 96×96，默认转 base64 内联 |
| 姓名 | `nickname`，无则回退 `username`；`verified` 时显示徽章 |
| 用户名 | `@username` |
| bio | `bio` 字段，最多 2 行，超出省略 |
| 元信息 | 公司 / 所在地 / 站点，以 ` · ` 连接；有注册时间时追加 `joined <date>` |
| 统计 | followers / following / repositories / stars / groups |

统计项取自 `follower_count`、`follow_count`、`public_repo_count`（无则 `repo_count`）、
`stars_count`、`group_count`。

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

## 区块（与上游 core 的差异）

上游的 `base` 拆成 `base.header` / `base.repositories` 等多个片段，
由 core 插件的 `config_order` 决定顺序与启用项。

我们不引入 core（它的主要职责是提交产物、格式转换与 Web 实例配置，
这些在流水线插件形态下都不需要，详见 [架构文档](../../ARCHITECTURE.md)），
改为在插件内用 `sections` 参数控制：

- **顺序固定**：头像 → 昵称 → bio → 统计。顺序本身不是需要配置的维度，
  上游需要 `config_order` 是因为插件数量多（40+），我们是 4 个。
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
插件内边距(8×2) + 身份区 + 统计区(上边距 8 + 高度 52)
```

身份区高度取决于 `sections`：

| `sections` | 身份区 | 总高（mock 数据） |
| --- | --- | --- |
| `avatar,stats` | 104（头像区） | 180 |
| `avatar` | 104 | 120 |
| `stats` | 按文字行估算（见下） | 171 |
| 空 | 同上 | 111 |

无头像时身份区按文字行数估算：名称行 48 + bio 26 + 元信息 21，至少 48。
估算值偏保守，宁可留白也不裁切。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
