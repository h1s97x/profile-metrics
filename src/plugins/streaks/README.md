# streaks

连续活跃天数：当前连续 / 最长连续 / 活跃天数，三个标量横排。

**数据源**：`GET /users/{username}/calendar`（与 calendar 插件同源，不引入新接口）

## 为什么单独做一个插件

calendar 已经把 365 天画成热力图，但「我已经连续活跃多少天」从色块里看不出来，
而这恰恰是最容易被追问的一个数。

## 口径

与 calendar 插件保持一致，实现见 `src/plugins/shared.ts`：

| 项 | 口径 |
| --- | --- |
| 活跃 | **任意字段非 0**（不等价于 `commit_count > 0`，实测存在 `{"score":5,"commit_count":0}`） |
| 连续 | 相邻活跃日相差 1 天 |
| 当前连续 | 最后一个活跃日必须是**今天或昨天**，否则视作已中断，记 0 |

## 参数

从 `src/plugins/streaks/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

_该插件没有可配置参数。_

<!--/options-->

## 示例

```yaml
settings:
  username: h1s97x
  plugins: streaks
```

## 高度

```
插件内边距(8×2) + 标题(24) + 数字区(48)
```

固定 88 —— 三个标量不随数据增减。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
