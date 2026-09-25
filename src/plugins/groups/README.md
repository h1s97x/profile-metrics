# groups

参与的团队。

**数据源**：`GET /users/{username}`（计数）+ `GET /users/{username}/groups`（列表）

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
插件内边距(8×2) + 标题(24) + 行数 × (行高 22 + 间距 2)
```

拿不到列表时为 `8×2 + 24 + 提示行 20`（60），提示行显示的是计数。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
