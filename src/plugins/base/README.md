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

从 `src/plugins/base/index.js` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `inline_avatar` | `PLUGIN_BASE_INLINE_AVATAR` | boolean | `true` | 头像转 base64 内联，避免跨域与外链失效 |

<!--/options-->

## 示例

```yaml
settings:
  username: h1s97x
  plugins: base
```

保留外链头像（更小体积）：

```yaml
settings:
  username: h1s97x
  plugins: base
  base_inline_avatar: false
```

## 高度

固定 180px：

```
头像区 104 + 统计区 52 + 分隔线与间距 24
```

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
