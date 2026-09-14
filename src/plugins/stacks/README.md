# stacks

技术栈分布：按仓库数统计使用的语言，横向条形图展示。

**数据源**：`GET /users/{username}/repos`（分页拉取，最多 300 个）

## 为什么不叫 languages

上游 lowlighter/metrics 的 `languages` 插件统计的是**代码字节数占比**
（GitHub 侧按仓库语言字节统计，并依赖 linguist-js 分析）。

CNB 只提供主/次语言的**名称与颜色**，没有字节数，也没有 Linguist 类接口，
无法复现该口径。本插件统计的是**仓库数分布**，回答的是：

> 我主要在哪些技术栈上工作？

而不是：

> 我写了多少代码？

两者不可混用，因此命名为 `stacks` 而非 `languages`，避免误导。

## 统计口径

| 来源 | 权重 |
| --- | --- |
| 主语言（`languages`） | `1` |
| 次语言（`second_languages`） | `0.5` |

次语言可用 `include_second: false` 排除。

超出 `limit` 的部分合并为 `Other`，避免"显示 8 条但实际有 13 种"的误导。

## 接口实际行为（实测）

**swagger 里的 `language` 字段在返回中不存在**，真实结构是对象：

```json
{
  "languages":        { "language": "Python", "color": "#3572A5" },
  "second_languages": { "language": "Shell",  "color": "#89e051" }
}
```

两者都可能为空字符串（空仓库），需过滤。

颜色直接取自接口返回的官方语言色，无需维护色表 —— 这点比上游省事。

## 注意事项

`/repos` 返回的是**用户可见仓库**，数量会大于用户详情里的 `public_repo_count`
（实测可见 174 个，而 `public_repo_count` 为 62）。卡片上显示的是扫描到的可见仓库数。

## 参数

从 `src/plugins/stacks/index.ts` 的 `inputs` 自动生成，请勿手改本表格：

<!--options-->

| 参数 | 环境变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `limit` | `PLUGIN_STACKS_LIMIT` | number | `8` | 展示的技术栈数量，0 表示全部（超出的合并为 Other）<br>≥ 0，≤ 20 |
| `include_second` | `PLUGIN_STACKS_INCLUDE_SECOND` | boolean | `true` | 是否按半权重计入次语言 |

<!--/options-->

## 示例

```yaml
settings:
  username: h1s97x
  plugins: stacks
```

只展示 5 项、且不计入次语言：

```yaml
settings:
  username: h1s97x
  plugins: stacks
  stacks_limit: 5
  stacks_include_second: false
```

## 高度

```
插件内边距(8×2) + 标题(24) + 行数 × (行高 22 + 间距 2)
```

行数 = `min(语言种类数, limit)`，`limit > 0` 且有溢出时再 +1（Other 行）。

## 相关

- [插件总览](../README.md)
- [classic 模板](../../templates/classic/README.md)
