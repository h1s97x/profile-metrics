# people

粉丝 / 关注 / 互关数量，并列出具体的用户。

**数据源**：`GET /users/{username}/followers`、`GET /users/{username}/following`，
计数另取 `GET /users/{username}` 的 `follower_count` / `follow_count`。

## 接口限制（实测）

关系接口只返回 4 个字段：

```json
[{ "nickname": "someone", "username": "someone", "is_following": true, "freeze": false }]
```

**不含 `avatar`**，因此做不出上游 people 插件那种头像墙 —— 那需要对每个用户再单独请求一次
用户接口（N+1 请求）。本插件按文本行呈现：昵称 + `@username`，互关的带 `mutual` 标签。

## 三个实现上的判断

**1. 计数不取列表长度**

两个关系接口只取第一页（100 条），粉丝过百时列表长度 ≠ 总数。
因此数量用用户接口的 `follower_count` / `follow_count`，列表只用于「展示是谁 + 算互关」。

**2. 互关按集合交集判定，不看 `is_following`**

该字段在两个列表里的语义并不对称，用它判定容易出错。
互关 = 关注列表 ∩ 粉丝列表，与平台 UI 的口径一致。

**3. 用户接口失败不拖垮整个插件**

计数只是锦上添花，拿不到时回退为列表长度，不让 `people` 因为缺一个 scope 就整块消失。

## 参数

从 `src/plugins/people/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_PEOPLE_LIMIT` | number | `5` | 展示的用户数，0 表示不展示列表<br>≥ 0，≤ 50 |
| `source` | `PLUGIN_PEOPLE_SOURCE` | array | `mutual,followers` | 列表来源与顺序，先出现的优先展示<br>可选：`mutual` / `followers` / `following` |

<!--/options-->

## 示例

默认（先互关，再粉丝，最多 5 人）：

```yaml
settings:
  username: h1s97x
  plugins: people
```

只看我关注的人，且不展开列表：

```yaml
settings:
  username: h1s97x
  plugins: people
  people_source: following
  people_limit: 0
```

## 高度

```
插件内边距(8×2) + 标题(24) + 行数 × (行高 22 + 间距 2)
```

列表为空（`limit: 0` 或确实没有关注关系）时改渲染一行提示，高度 `20`，避免卡片塌成一条缝。

## 相关

- [插件总览](../README.md)
- [base](../base/README.md) —— 也有 followers / following 计数，但不含名单
