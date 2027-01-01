# groups

参与的团队。

**数据源**：`GET /users/{username}`（计数；GitHub 侧同时带回团队列表 `group_list`）；
用户详情没有 `group_list` 时退回列表端点 —— CNB `GET /users/{username}/groups`、GitHub `GET /users/{username}/orgs`。

## 用户详情带回的团队列表优先

GitHub 适配器在一次用户查询里顺带取回 `organizations(first: 20) { totalCount nodes { login name } }`：
`totalCount` 归一成 `group_count`，`nodes` 归一成 `ApiUser.group_list`（`{ name, slug }`）。

插件**优先用 `group_list`**，此时不再请求列表端点 —— 少一次请求，而且能看到公开列表端点
`/users/{u}/orgs` 看不到的**私有成员身份**（用自己令牌查询时）。`nodes` 为空时不写该字段，
插件照旧退回列表端点。

**CNB 的用户接口没有 `group_list`**，因此 CNB 侧仍走下面的列表端点（未实测）。

## 列表端点未实测

`Api` 接口里没有封装 `/groups`，只能走 `api.request` 直连，
而本地无访问令牌无法验证它是否存在、返回什么结构。

因此这里做成**能用就用，拿不到就退化成计数**：

- 请求失败、404、无权限 —— 都不抛错
- 结构不符（既不是数组，也没有 `list` / `data` / `groups` / `items`） —— 当作没有

卡片照常渲染出 `group_count`，而不是把整块变成告警块。
若实测发现端点另有结构，只需改 `toList()` 的候选 key。

## 参数

从 `src/plugins/groups/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_GROUPS_LIMIT` | number | `5` | 展示的团队数量，0 表示全部<br>≥ 0，≤ 20 |

<!--/options-->

## 示例

```yaml
settings:
  username: h1s97x
  plugins: groups
```

## 高度

```
插件内边距(8×2) + 标题(24) + 行数 × (行高 24 + 间距 2)
```

拿不到列表时为 `8×2 + 24 + 提示行 24`（64），提示行显示的是计数。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
