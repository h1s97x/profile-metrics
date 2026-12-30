# 模板

模板决定卡片的**外观**：SVG 外壳、样式、以及每个插件如何渲染。

```
src/templates/<name>/
├── image.svg.ejs        SVG 外壳
├── style.css            样式
├── partials/<插件>.ejs   插件渲染片段
└── README.md            模板文档
```

## 可用模板

| 模板 | 风格 | 文档 |
| --- | --- | --- |
| `classic` | 单列纵向，类 GitHub 卡片，纯 SVG 图元（无 foreignObject），5 套预设 × light / dark 双版 | [→](./classic/README.md) |
| `terminal` | 等宽字体 + `$` 提示符，命令行输出风格 | [→](./terminal/README.md) |

## 高度由插件决定，模板改不了

两个模板对**同一份数据**渲染出**完全相同的高度**（实测 4 个插件均为 778）：

```
classic   -> 480x778
terminal  -> 480x778
```

因为 `height(data)` 是插件声明的，模板只是渲染方。
这意味着新增模板时，partial 必须**适配已有的高度声明**，不能自由增删内容行 ——
这是不引入 Puppeteer 的代价，详见 [terminal 模板](./terminal/README.md#高度由插件决定模板不能改)。

## 模板与插件解耦

模板按**插件名**查找片段（`partials/<插件名>.ejs`），插件不知道自己会被哪些模板渲染。
因此新增模板时只需提供它支持的插件片段，无需回头修改任何插件。

模板未提供某插件的片段时，会给出明确错误而非崩溃：

```
模板 "x" 未提供 calendar 的渲染片段（缺少 partials/calendar.ejs）
```

这样同一个插件在不同模板下可以有完全不同的呈现，
而插件代码保持不变 —— 这也是没让插件自带 `partial` 字段的原因。

## 新增模板

1. 在 `src/templates/` 下建目录，至少包含 `image.svg.ejs` 与 `style.css`
2. 为希望支持的插件各写一个 partial
3. 用 `template: <name>` 指定

`listTemplates()` 会自动发现新目录，无需登记。
