# contributions

把一年的活跃拆成**提交 / PR / Code Review / Issue** 四类计数，并用色条展示各項占比。

**数据源**：`GET /users/{username}/calendar`

与 [`calendar`](../calendar/README.md) 同源：同一个接口，热力图看分布，本插件看总量。

## 字段口径（实测）

| 展示项 | 取数字段 | 说明 |
| --- | --- | --- |
| `commits` | `commit_count` | 提交数 |
| `pull_requests` | `valid_pr_count` | **有效** PR 数 |
| `code_reviews` | `valid_cr_count` | **有效** Code Review 数 |
| `issues` | `issues_count` | Issue 数 |
| `score` | `score` | 平台活跃分，浮点，累计后取整展示 |

接口同时返回 `pr_count` 与 `valid_pr_count`，前者含未通过校验的 PR。
本插件统一取 `valid_*`，与平台活跃分口径一致 —— 否则「PR 数」会虚高于个人主页显示的值。

## 两点实现约束

**1. 不传 `year` 时接口返回哪一年没有保证**

文档未定义默认行为，因此请求带上 `year` 只作为优化，
拿到数据后仍按 key 的年份前缀过滤一次，保证统计口径就是指定年份。

**2. 活跃天数与勾选项无关**

口径是「任意字段非 0」，与 `calendar` 一致。
若按所选 `items` 之和判断，用户只勾 `score` 时活跃天数就会跟着变。

## 参数

从 `src/plugins/contributions/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `year` | `PLUGIN_CONTRIBUTIONS_YEAR` | number | `0` | 统计年份，0 表示当前年份<br>≥ 0，≤ 9999 |
| `items` | `PLUGIN_CONTRIBUTIONS_ITEMS` | array | `commits,pull_requests,code_reviews,issues` | 展示的统计项，顺序即展示顺序（GitHub 上 score 无口径，会被忽略）<br>可选：`commits` / `pull_requests` / `code_reviews` / `issues` / `score` |

<!--/options-->

## 示例

默认（当年、四项）：

```yaml
settings:
  username: h1s97x
  plugins: contributions
```

只看提交与 Code Review，并统计 2025 年：

```yaml
settings:
  username: h1s97x
  plugins: contributions
  contributions_year: 2025
  contributions_items: commits,code_reviews
```

## 高度

```
插件内边距(8×2) + 标题(24) + 行数 × (行高 22 + 间距 2)
```

默认 4 项 → `136`。行数由 `items` 决定，高度在 `prepare()` 中算出。

## 相关

- [插件总览](../README.md)
- [calendar](../calendar/README.md) —— 同一接口的热力图视图

## 备注

与 `calendar` 同时启用时会请求同一接口两次。跨插件缓存属于独立的工程优化，尚未实现。
