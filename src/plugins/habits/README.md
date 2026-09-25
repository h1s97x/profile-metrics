# habits

活跃分在一周七天上的分布。

**数据源**：`GET /users/{username}/calendar`（与 calendar 插件同源）

## 为什么没有「提交时段」

上游的 habits 统计的是**几点提交**，依赖 commit 的时间戳。
CNB 的 `/activities` 里 `commits[].time` 是数字且语义未定，
拿它推时段没有依据，因此这里只做**星期分布** —— 这一项从日历就能算出来。

## 口径

按**活跃分累计**，而不是活跃天数：
否则「周三只活跃过 2 天但每天都很猛」会被淹没在天数里。

## 参数

从 `src/plugins/habits/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

_该插件没有可配置参数。_

<!--/options-->

## 示例

```yaml
settings:
  username: h1s97x
  plugins: habits
```

## 高度

```
插件内边距(8×2) + 标题(24) + 图表(56)
```

固定 96。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
