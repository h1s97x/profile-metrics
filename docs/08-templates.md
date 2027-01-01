# 08 · 模板体系

模板决定卡片的**外观**：SVG 外壳、样式、以及每个插件如何渲染。

## 目录约定

```
src/templates/<name>/
├── image.svg.ejs         SVG 外壳（根元素、样式、告警块、各区块与页脚）
├── style.css             样式（语义色 class / 主题变量）
├── partials/<插件名>.ejs   每个插件一个渲染片段
└── README.md             模板文档
```

`listTemplates()` 读取 `src/templates` 下的一级目录名，**新增模板无需登记**。

## 可用模板

| 模板 | 风格 | 特色 | 文档 |
| --- | --- | --- | --- |
| `classic` | 单列纵向，类 GitHub 卡片 | **纯 SVG 图元**（无 foreignObject）：圆角描边卡片、顶部主色色带、图标+标题+右主指标、SVG 进度条与热力图；5 套预设 × light / dark 双版 | [→](../src/templates/classic/README.md) |
| `terminal` | 等宽字体 + `$` 提示符，命令行输出风格 | `█` / `░` 字符条、`$ ls ~/pinned` 式命令标题（仍是 foreignObject 内嵌 HTML） | [→](../src/templates/terminal/README.md) |

## 外壳模板 `image.svg.ejs`

### 可用变量（由 `renderSvg` 传入）

| 变量 | 说明 |
| --- | --- |
| `width` / `height` | **输出**画布尺寸（写死在根元素，由插件声明高度累加得出，不做实测回填） |
| `designWidth` / `designHeight` / `scale` | 设计坐标系尺寸与缩放系数；内容整体包在 `scale(scale)` 组里 |
| `style` | `style.css` 内容（classic 先经调色板替换 `{{token}}`）经 `<![CDATA[]]>` 包裹、`<%- %>` 原样输出 |
| `sections` | 片段数组，逐个用 `<%- section.html %>` 输出 |
| `theme` | `light` / `dark`（写进根节点 class `theme-<theme>`） |
| `palette` | 当前调色板：`preset` / `background` / `fg` / `muted` / `border` / `accent` / `accentFg` / `card` / `track` / `cal[5]` / `bandOpacity` |
| `background` | 画布背景色（transparent 预设为 `none`） |
| `footer` | 页脚文本 |
| `warnings` / `warningsHeight` | 告警列表与告警块高度 |
| `padding` / `gap` | 布局参数（classic 按它们手工算 y 坐标；terminal 以 CSS 变量 `--profile-metrics-gap` 透传） |
| `innerWidth` | **设计坐标系**内宽 `DESIGN_WIDTH - padding * 2`（默认 358） |
| `h` | `src/svg.ts` 基元命名空间（classic 外壳用它画告警块与页脚） |
| `username` | 用于 `aria-label` |

### classic：纯 SVG 结构

classic 外壳不使用 `foreignObject`：所有内容都是 `<g>` / `<rect>` / `<text>`，根节点带
`class="profile-metrics theme-<theme> preset-<preset>"`。外壳先算好各块 `y` 坐标，再统一平移到
`translate(padding, padding)` 的坐标系里：

```ejs
<svg xmlns="http://www.w3.org/2000/svg" width="<%= width %>" height="<%= height %>" viewBox="0 0 <%= width %> <%= height %>"
     role="img" aria-label="profile-metrics for <%= username %>" class="profile-metrics theme-<%= theme %> preset-<%= palette.preset %>">
  <style><![CDATA[<%- style %>]]></style>
  <defs>
    <linearGradient id="cm-band" ...>…</linearGradient>
    <clipPath id="cm-card"><rect width="<%= width %>" height="<%= height %>" rx="10" /></clipPath>
  </defs>
  <g clip-path="url(#cm-card)">
    <rect width="<%= width %>" height="<%= height %>" fill="<%= background %>" />
    <!-- 主色色带（有 bandOpacity 时） -->
    <g transform="scale(<%= scale %>)">
      <g transform="translate(<%= padding %>, <%= padding %>)">
        <!-- 告警块 <g class="plugin-warnings" data-height="N"> -->
        <!-- 各插件片段 <g class="plugin-section" transform="translate(0, y)"> -->
        <!-- 页脚 <g class="plugin-footer"> -->
      </g>
    </g>
  </g>
  <rect x="0.5" y="0.5" width="<%= width - 1 %>" height="<%= height - 1 %>" rx="9.5" fill="none"
        stroke="<%= palette.border %>" stroke-width="1" />
</svg>
```

卡片底色用 `<clipPath id="cm-card">` 裁出 `rx=10` 的圆角，边框单独画在 `0.5` 偏移处，
因此边框落在画布内、不占高度。

### terminal：HTML-in-foreignObject 结构

terminal 保持旧结构（根元素无 class，容器 div 多一个 `term` 类，背景矩形 `rx="0"`）：

```ejs
<svg xmlns="http://www.w3.org/2000/svg" width="<%= width %>" height="<%= height %>" viewBox="0 0 <%= width %> <%= height %>" role="img" aria-label="profile-metrics for <%= username %>">
  <style><![CDATA[<%- style %>]]></style>
  <rect width="100%" height="100%" fill="<%= background %>" rx="0" />
  <foreignObject x="0" y="0" width="100%" height="100%">
    <div xmlns="http://www.w3.org/1999/xhtml" class="profile-metrics term theme-<%= theme %>" style="width:<%= designWidth %>px;transform:scale(<%= scale %>);transform-origin:0 0;padding:<%= padding %>px;--profile-metrics-gap:<%= gap %>px">
      <!-- 告警块（可选） / 各插件片段 / 页脚（可选） -->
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
| `width` / `padding` | **设计**宽度（恒为 `DESIGN_WIDTH` = 390）与内边距 |
| `innerWidth` | `DESIGN_WIDTH - padding * 2`（默认 358，设计单位） |
| `scale` | 输出宽度 / 设计宽度；按绝对像素排布的细节用 `h.px(值, scale)` 换算 |
| `h` | `src/svg.ts` 纯 SVG 基元（classic 片段用它画文字/图标/进度条） |

### 两条硬性约定

**1. 必须显式声明高度**

```ejs
<!-- classic：纯 SVG 片段，data-height 写在根 <g> 上 -->
<g class="plugin-x" data-height="<%= height %>">
<!-- terminal：HTML 片段，style 写死高度 -->
<section class="plugin-x" style="height:<%= height %>px">
```

高度契约的前提是片段实际占用高度与插件声明一致（不做浏览器实测）。
classic 的几何全部按 `height` 内的固定行高排布（头部 `top=8 h=24`、正文 `y=32` 起、行距 24），
写 `auto` 或让内容超出 `height` 都会导致重叠或裁切。

**2. 宽度需自行把控**

可用宽度 = `innerWidth`（默认 `390 - 32`，即设计宽 390 扣掉左右内边距各 16）。超出不会裁切，但会盖到相邻列；
尺寸随内容变化的部分（如热力图格子）应在 `prepare()` 中按可用宽度算好，通过 `data` 传给模板。
classic 片段里超长文本用 `h.fitText(text, maxWidth, size)` 截断加 `…`，不要写死 358。

片段一律在**设计坐标系**里排布（`width` / `innerWidth` 恒为设计值），输出宽度只通过 `scale` 起作用：
整体等比缩放由外壳完成，需要按绝对像素排布的细节（上游 480px 下的 13px 计数行、10px 日期）
用 `h.px(值, scale)` 换算成设计坐标。

### 示例：`classic` 的 contributions 片段

```ejs
<g class="plugin-contributions" data-height="<%= height %>">
  <%- h.head({ icon: "activity", title: `Contributions · ${data.year}`, metric: `${data.activeDays} active day${data.activeDays === 1 ? "" : "s"}`, right: R }) %>
  <% (data.items || []).forEach((item, index) => { %>
    <%- h.circle(L + 4, h.rowCenter(index), 4, { fill: item.color }) %>
    <%- h.text(h.fitText(item.label, nameW, 11), { x: L + 14, y: h.rowBaseline(index, 11), size: 11, tone: "fg" }) %>
    <%- h.rect({ x: barX, y: h.rowCenter(index) - 3, width: barW, height: 6, rx: 3, fill: "track" }) %>
    ...
  <% }) %>
</g>
```

高度由 `data-height` 声明；行坐标由 `h.rowCenter(i)` / `h.rowBaseline(i, size)` 按固定节距 24 算出，
一切用户文本经 `h.text(...)` 输出（内部 `escapeXml` 转义）。

### 转义约定

用户可控字段（昵称、bio、仓库名、语言名……）**一律用 `<%= %>`**（会 HTML 转义），
**不要**用 `<%- %>`。产物会内嵌到 README 展示，用错会引入 SVG 注入。

---

## 高度由插件决定，模板改不了

两个模板对**同一份数据**渲染出**完全相同的高度**（设计高度 924；默认输出宽度 480 时输出高度 = `ceil(924 × 480/390)` = 1138）：

```
classic   -> 480x1138
terminal  -> 480x1138
```

因为 `height(data)` 是插件声明的，模板只是渲染方。
若改用浏览器实测高度，高度就由模板决定，模板可自由增删内容行；本项目不行。

**代价**：新增模板时 partial 必须主动适配已有高度：

- 想加内容行，就得压缩其他行的高度（terminal 的日历标题行压到 12px，只放得下 9px 字号）
- 高度随内容变化的区块用 `flex: 1` 填满剩余空间，而不是写死行高 ——
  `base` 的身份区在 `sections` 不同时可用高度不同，写死就会错位

该约束由测试双向锁住：同一插件在各模板下**高度一致**（解耦成立）、**呈现不同**（解耦有意义）。

## 主题机制

### `classic`：调色板预设 × 深浅 × 自定义主色

配色集中在 `src/palette.ts`。`renderSvg` 先 `resolvePalette({ preset, theme, accent })` 得到一张调色板，
再用 `applyTokens(css, cssTokens(palette))` 把 `style.css` 里的 `{{fg}}` / `{{accent}}` / `{{cal0}}` 之类占位符
替换成具体色值，最后把处理过的 CSS 内联进 `<style>`。模板与 partial 只写**语义 class**，不写死色值：

| 来源 | 取值 |
| --- | --- |
| `preset` | `github`（默认）、`tokyonight`、`gruvbox`、`radical`、`transparent` |
| `theme` / `themes` | `light` / `dark`；`themes: light,dark` 一次出两版 |
| `accent` | `#rgb` / `#rrggbb`，覆盖预设强调色，并按主色亮度推导 `accentFg` 与热力图色阶 |

| class 组 | 用途 |
| --- | --- |
| `cm-fg` / `cm-muted` / `cm-accent` / `cm-accent-fg` | 文字与图形填充色 |
| `cm-card` / `cm-track` / `cm-border` / `cm-white` | 卡片底、进度条槽、边框、固定白 |
| `cm-s-fg` / `cm-s-muted` / `cm-s-accent` / `cm-s-border` | 描边色 |
| `cm-c-fg` / `cm-c-muted` / `cm-c-accent` / `cm-c-accent-fg` / `cm-c-white` | 嵌套图标（`currentColor`）颜色 |
| `cal-l0` ~ `cal-l4`、`cal-today` | 热力图色阶与今日描边 |
| `achv-locked` | 未解锁成就整格半透明 |

预设名与深浅同时写在根节点 class 上：`class="profile-metrics theme-<theme> preset-<preset>"`，
便于排查与外部样式覆盖。`transparent` 预设与 `github` 同色，但背景填充为 `none`（不铺底色）、不画色带，
仍保留卡片描边（`palette.border`）；`bandOpacity = 0` 时外壳不输出 `<linearGradient id="cm-band">`。

**双版不重排版**：`themes: light,dark` 时每张卡只换调色板重新渲染一次，几何完全相同、字节数相同，
README 用 `<picture>` 切深色时不会跳动或错位。

### classic 的视觉约定

- 卡片是一张圆角描边卡片：`<clipPath id="cm-card">` 裁出 `rx=10` 的底色圆角，边框单独一条
  `x/y=0.5` 的描边矩形，落在画布内、不占高度。
- 顶部 150px 主色渐变色带（`cm-band`），`transparent` 预设不画。
- 区块之间**没有分隔线**，靠 `gap` 留白；也不要改回 border/padding 式的分隔 —— 几何是手工算的，
  任何额外高度都会把页脚挤出画布。
- 每个区块头部是「图标 + 标题（主色）+ 右对齐主指标」，由 `h.head({ icon, title, metric, right })`
  统一放在 `top=8, height=24` 的行内；正文从 `y=32` 开始。图标在 `src/svg.ts` 的 `ICONS` 里，
  由 `h.icon(name, …)` 输出纯 SVG `<path>`，用语义色 class 着色，不硬编码颜色。
- 空头像（空串或 `utils.PLACEHOLDER`）画主色圆 + 首字母 monogram，而不是灰色人形占位图。

### `terminal`

terminal 仍是 HTML-in-`foreignObject`，样式通过 CSS 自定义属性实现主题切换，不使用调色板占位符：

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
| `base` | 头像 + 昵称 + 图标元信息行（插件按可用宽度流式换行，最多 4 行）+ 统计条 | `$ whoami` + 文本行 + 统计短语 |
| `pinned` | 仓库行：图标 + 名称 + 标题行日期（created）+ 描述行 + 计数行（语言色点 / license / ★ / fork / issue / PR） | `$ ls ~/pinned` + 三段式条目（名称 / 描述 / 计数） |
| `calendar` | 色块热力图 + 月份标签（重叠时让位给后面的月份，越界不画） | `$ activity --metric=x` + 色块 + 图例 |
| `stacks` | 整体占比条 + 圆点明细行 | `███░░░` 字符条 |
| `repositories` | 仓库行：同上，日期为 updated | `$ ls ~/repos` + 三段式条目 |
| `stars` | 仓库行：名称用 owner/name，日期为 starred | `$ stars` + 三段式条目 |
| `activity` | 计数副标题 + 仓库行（日期为 created） | `$ activity` + 三段式条目 |
| `achievements` | 4 列成就格（档位名 + 名称 + 进度环与图标 + 实际数值胶囊） | 两列文本 + `✓` / `·` 标记（档位名 + 名称 · 数值） |
| `streaks` | 三个大数字横排 | 单行 `current 12d · longest 45d` |
| `score` | 12 根月度柱子 | `▁▃▇…` 字符柱 |
| `habits` | 7 根星期柱子 + 事实行 + 语言占比条与 3 列图例（语言图仅 GitHub） | `▁▃▇…` 字符柱 + 事实行 + 语言文本行（仅 GitHub） |
| `groups` | 团队名 + slug | `$ ls ~/groups`（拿不到列表时只报计数） |
| `steam` | 玩家信息行 + 每款游戏一块（图标/类型/时长/成就） | `$ steam` + 文本行 |
| `contributions` | 圆点 + 名称 + 进度条 + 数值 | `$ contributions --year=…` + 字符条行 |
| `people` | 粉丝 / 关注 / 互关名单 | `$ people` + 文本行 |

四个仓库行插件的 classic 片段共用 `h.repoRow(row, { top, width: innerWidth, scale })`：
标题行 20 + 描述行 18 + 计数行 18（有描述 56，无描述 40），行距 6，全部按设计单位；
计数行与日期按上游 480px 的绝对像素排（`h.px(值, scale)`），一行放不下时先逐级收紧项间距
（16 → 12 → 8 → 6 → 4），仍放不下才从尾部丢项，保证不越出卡片右边界。

`achievements` 的格高同样按上游 480px 的绝对像素折算（档位名 13 + 名称 15 + 间距 2 +
成就环 44 + 间距 1 + 计数胶囊），但几何由**插件**算好放进 `data.cell`（`outputPx(值, scale)`），
片段只取用 —— 高度契约要求声明值与实际排版严格一致，两处各算一份必然对不齐。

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
