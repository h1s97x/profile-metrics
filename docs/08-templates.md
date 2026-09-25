# 08 · 模板体系

模板决定卡片的**外观**：SVG 外壳、样式、以及每个插件如何渲染。

## 目录约定

```
src/templates/<name>/
├── image.svg.ejs         SVG 外壳（根元素、样式、foreignObject、告警块、页脚）
├── style.css             样式（含主题变量）
├── partials/<插件名>.ejs   每个插件一个渲染片段
└── README.md             模板文档
```

`listTemplates()` 读取 `src/templates` 下的一级目录名，**新增模板无需登记**。

## 可用模板

| 模板 | 风格 | 特色 | 文档 |
| --- | --- | --- | --- |
| `classic` | 单列纵向，类 GitHub 卡片 | light / dark 双主题，圆角描边卡片、区块分隔线、标题图标、div 进度条、色块热力图 | [→](../src/templates/classic/README.md) |
| `terminal` | 等宽字体 + `$` 提示符，命令行输出风格 | `█` / `░` 字符条、`$ ls ~/pinned` 式命令标题 | [→](../src/templates/terminal/README.md) |

## 外壳模板 `image.svg.ejs`

两个模板的外壳**同构**，差异仅在根元素的 class（terminal 多一个 `term`）。

### 可用变量（由 `renderSvg` 传入）

| 变量 | 说明 |
| --- | --- |
| `width` / `height` | 画布尺寸（写死在根元素，由插件声明高度累加得出，不做实测回填） |
| `style` | `style.css` 内容，经 `<![CDATA[]]>` 包裹、`<%- %>` 原样输出 |
| `sections` | 片段数组，逐个用 `<%- section.html %>` 输出 |
| `theme` / `background` | 主题名与背景色 |
| `footer` | 页脚文本 |
| `warnings` / `warningsHeight` | 告警列表与告警块高度 |
| `padding` / `gap` | 布局参数（`gap` 以 CSS 变量 `--cnb-metrics-gap` 透传） |
| `username` | 用于 `aria-label` |

### 结构

背景矩形的圆角 `rx` 需与容器 `.cnb-metrics` 的 `border-radius` 一致，否则描边会戳出底色：
classic 为 `rx="10"`，terminal 仍是 `rx="0"`（直角，符合命令行观感）。

```ejs
<svg width="<%= width %>" height="<%= height %>" viewBox="0 0 <%= width %> <%= height %>" role="img" aria-label="cnb-metrics for <%= username %>">
  <style><![CDATA[<%- style %>]]></style>
  <rect width="100%" height="100%" fill="<%= background %>" rx="10" />
  <foreignObject x="0" y="0" width="100%" height="100%">
    <div xmlns="http://www.w3.org/1999/xhtml" class="cnb-metrics theme-<%= theme %>" style="padding:<%= padding %>px;--cnb-metrics-gap:<%= gap %>px">
      <!-- 告警块（可选） -->
      <!-- 各插件片段 -->
      <!-- 页脚（可选） -->
    </div>
  </foreignObject>
</svg>
```

---

## 插件片段 `partials/<插件名>.ejs`

### 查找规则

模板按**插件名**查找片段，插件不声明自己用哪个片段。
这样插件就不知道自己被哪些模板渲染 —— 新增模板无需回头改插件。

模板未提供某插件的片段时，`renderPartial` 会把 `ENOENT` 转成明确错误：

```
模板 "x" 未提供 calendar 的渲染片段（缺少 partials/calendar.ejs）
```

### 可用变量（由 `renderPartial` 传入）

| 变量 | 说明 |
| --- | --- |
| `data` | 插件 `prepare()` 的返回值 |
| `height` | 插件 `height(data)` 的结果 |
| `plugin` | 插件模块本身（可访问 `name` / `inputs`） |

### 两条硬性约定

**1. 必须显式声明高度**

```ejs
<section class="plugin-x" style="height:<%= height %>px">
```

高度契约的前提是 HTML 实际高度与插件声明一致（不做浏览器实测）。
用 `auto` 会导致累加出错，出现空白或裁切。

**2. 宽度需自行把控**

可用宽度 = `width - 32`（画布左右内边距各 16）。超出不会裁切，但会挤压布局。
尺寸随内容变化的部分（如热力图格子）应在 `prepare()` 中按可用宽度算好，通过 `data` 传给模板。

### 示例：`classic` 的日历片段

```ejs
1:1:src/templates/classic/partials/calendar.ejs
<section class="plugin-calendar" style="height:<%= height %>px;--cal-cell:<%= data.cell %>px;--cal-gap:<%= data.gap %>px">
```

高度由 `height` 写死，格子尺寸由 `prepare()` 算好后经 `data.cell` / `data.gap` 传入 CSS 变量。

### 转义约定

用户可控字段（昵称、bio、仓库名、语言名……）**一律用 `<%= %>`**（会 HTML 转义），
**不要**用 `<%- %>`。产物会内嵌到 README 展示，用错会引入 SVG 注入。

---

## 高度由插件决定，模板改不了

两个模板对**同一份数据**渲染出**完全相同的高度**（实测 4 个插件均为 778）：

```
classic   -> 480x778
terminal  -> 480x778
```

因为 `height(data)` 是插件声明的，模板只是渲染方。
若改用浏览器实测高度，高度就由模板决定，模板可自由增删内容行；本项目不行。

**代价**：新增模板时 partial 必须主动适配已有高度：

- 想加内容行，就得压缩其他行的高度（terminal 的日历标题行压到 12px，只放得下 9px 字号）
- 高度随内容变化的区块用 `flex: 1` 填满剩余空间，而不是写死行高 ——
  `base` 的身份区在 `sections` 不同时可用高度不同，写死就会错位

该约束由测试双向锁住：同一插件在各模板下**高度一致**（解耦成立）、**呈现不同**（解耦有意义）。

## 主题变量

样式通过 CSS 自定义属性实现主题切换，插件片段应复用这些变量而非硬编码颜色。
主题由根元素上的 `theme-light` / `theme-dark` 类切换（`theme` 参数）。

### `classic`

| 变量 | 用途 | light | dark |
| --- | --- | --- | --- |
| `--bg` | 背景 | `#ffffff` | `#0d1117` |
| `--fg` | 主文字 | `#1f2328` | `#e6edf3` |
| `--muted` | 次要文字 | `#656d76` | `#8b949e` |
| `--border` | 边框 | `#d0d7de` | `#30363d` |
| `--accent` | 强调色 | `#0969da` | `#58a6ff` |
| `--card` | 头像底色 / 告警块底色 | `#f6f8fa` | `#161b22` |
| `--track` | 进度条槽 | `#eaeef2` | `#21262d` |
| `--cal-0` ~ `--cal-4` | 热力图色阶 | 见 `style.css` | 见 `style.css` |

### classic 的视觉约定

整张卡片画成一张圆角描边卡片：容器 `.cnb-metrics` 用 `border` + `border-radius`，
配合背景矩形的 `rx`。容器是 `border-box`，边框落在画布内而不撑高盒子 ——
画布高度是插件声明值累加出来的，多 2px 就会把页脚挤出可视区。

区块之间用一条分隔线而非纯留白。分隔线**不能**写成 `section` 的 `border-top` 或 `padding-top`：
`section` 是 `border-box` 且高度由插件写死，任何额外的盒子尺寸都会挤压内容（表现为文字被裁）。
因此用绝对定位的伪元素画在间距正中，两端渐隐：

```css
.cnb-metrics > section + section::before {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: calc(var(--cnb-metrics-gap, 12px) / -2);
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--border) 15%, var(--border) 85%, transparent);
}
```

区块标题的线性图标集中在 `classic/icons.ejs`，partial 只声明要哪个图标：
`include("../icons.ejs", { name: "calendar" })`。
图标走 `stroke="currentColor"`，颜色由 `.head-icon` 的 `color` 跟随主题，不硬编码。

### `terminal`

| 变量 | 用途 | light | dark |
| --- | --- | --- | --- |
| `--bg` / `--fg` | 背景 / 主文字 | 同 classic | 同 classic |
| `--prompt` | `$` 提示符 | `#0969da` | `#3fb950`（绿） |
| `--comment` | 注释 `#` | `#8b949e` | `#6e7681` |
| `--bar` / `--bar-bg` | 进度条 `█` / `░` | `#0969da` / `#d8dee4` | `#3fb950` / `#21262d` |
| `--cal-0` ~ `--cal-4` | 活跃度色阶 | 蓝绿系 | 终端绿系 |

terminal 的 class 名带 `term-` 前缀，与 classic 的样式互不干扰。

## 插件呈现对照

| 插件 | classic | terminal |
| --- | --- | --- |
| `base` | 头像 + 昵称 + 统计条 | `$ whoami` + 文本行 + 统计短语 |
| `pinned` | 卡片列表 + 语言色点 | `$ ls ~/pinned` + 单行条目 |
| `calendar` | 色块热力图 + 月份标签 | `$ activity --metric=x` + 色块 + 图例 |
| `stacks` | div 进度条 | `███░░░` 字符条 |
| `repositories` | 仓库行 + 语言胶囊 + 更新时间 | `$ ls ~/repos` + 单行条目 |
| `activity` | 计数副标题 + 仓库行 | `$ activity` + 单行条目 |
| `achievements` | 4 列徽章墙（图标块 + 标签） | 两列文本 + `✓` / `·` 标记 |
| `streaks` | 三个大数字横排 | 单行 `current 12d · longest 45d` |
| `score` | 12 根月度柱子 | `▁▃▇…` 字符柱 |
| `habits` | 7 根星期柱子 | `▁▃▇…` 字符柱 |
| `groups` | 团队名 + slug | `$ ls ~/groups`（拿不到列表时只报计数） |
| `steam` | 玩家信息行 + 每款游戏一块（图标/类型/时长/成就） | `$ steam` + 文本行 |

高度由插件声明，因此上表每一行在两个模板下**高度相同**、呈现不同 ——
`achievements` 尤其明显：classic 排 4 列，terminal 必须排 2 列才装得下同一个高度。

## 新增模板

1. 在 `src/templates/` 下建目录，至少包含 `image.svg.ejs` 与 `style.css`
2. 为希望支持的插件各写一个 partial（**须适配插件已声明的高度**）
3. 用 `template: <name>` 指定

未提供的插件会报明确错误而非崩溃；`listTemplates()` 自动发现新目录。

## 相关文档

- [渲染层（renderer.ts）](./06-renderer.md)
- [插件体系](./07-plugin-system.md)
- [整体架构（模板与插件解耦）](./02-architecture.md)
