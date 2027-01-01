# classic 模板

默认模板。单列纵向排布，类 GitHub 卡片风格，**纯 SVG 图元**（不内嵌 HTML，不用 `foreignObject`），
支持 light / dark 双版与 5 个主题预设。

## 文件

```
src/templates/classic/
├── image.svg.ejs          SVG 外壳：根元素、样式、背景/色带、告警块、各区块、页脚
├── style.css              样式（语义色 class + 花括号占位符，由 palette 替换成具体色值）
└── partials/<插件名>.ejs   每个插件一个渲染片段（根节点 <g class="plugin-<名>" data-height="N">）
```

图标与绘图基元不在模板里，而是从 `src/svg.ts` 以 `h` 引入：`h.text(...)`、`h.rect(...)`、
`h.circle(...)`、`h.line(...)`、`h.icon("calendar", ...)`、`h.head({ icon, title, metric })`、
`h.fitText(...)` / `h.stackLines(...)` / `h.pill(...)` 等，全部输出纯 SVG 字符串。

## 可用变量

partial 里可用：`data`（插件 `prepare` 返回值）、`height`（`height(data)`）、`plugin`、
`width`（**设计宽度**，恒为 390）、`padding`（画布内边距）、`innerWidth`（= `width - padding*2`，默认 390-32=358）、
`scale`（输出宽度 / 设计宽度，用于把绝对像素换算回设计坐标，如 `h.px(13, scale)`）、`h`（svg 基元）。

外壳 `image.svg.ejs` 另外可用：`style`、`sections`、`theme`、`footer`、`background`、`palette`、
`warnings` / `warningsHeight`、`gap`、`username`、`designWidth` / `designHeight` / `scale`
（`width` / `height` 是输出像素，内容包在 `scale(k)` 组里）。

## 版式约定

- 画布是一张圆角描边卡片：`<clipPath id="cm-card">` 裁出 `rx=10` 的底，边框单独画一条
  `x/y=0.5` 的描边矩形，因此边框落在画布内、不占高度。
- 顶部有一条 150px 高的主色色带（`cm-band` 渐变），`transparent` 预设不画。
- 区块没有分隔线，靠 `gap` 留白；每个区块内部左右各缩进 8。
- 每个区块的头部是**图标 + 标题（主色 12/600）+ 右对齐主指标（次要色 10.5）**，
  基线统一由 `h.head` 放在 `top=8, height=24` 的行里；正文从 `y=32` 开始。
- 列表行距 24（行高 22），通过 `h.rowBaseline(i, size)` 取基线；空态文案画在 `y=32` 的行中心。
- 标题太长时用 `h.fitText(text, maxWidth, size)` 截断加 `…`，**不会**溢出到相邻列。

## 主题：预设 × 深浅 × 自定义主色

配色集中在 `src/palette.ts`，模板只写语义：

| 来源 | 取值 |
| --- | --- |
| 预设 `preset` | `github`（默认）、`tokyonight`、`gruvbox`、`radical`、`transparent` |
| 深浅 `theme` / `themes` | `light` / `dark`；`themes: light,dark` 一次出两版 |
| 自定义主色 `accent` | `#rgb` 或 `#rrggbb`，覆盖预设强调色 |

`style.css` 里是 `{{fg}}` `{{accent}}` `{{cal0}}` 之类的占位符，由 `applyTokens(css, cssTokens(palette))` 替换。
partial 只使用命名色：

| class | 用途 |
| --- | --- |
| `cm-fg` / `cm-muted` / `cm-accent` / `cm-accent-fg` | 文字与图形的填充色 |
| `cm-card` / `cm-track` / `cm-border` / `cm-white` | 卡片底、进度条槽、边框、固定白 |
| `cm-s-fg` / `cm-s-muted` / `cm-s-accent` / `cm-s-border` | 描边色 |
| `cm-c-fg` / `cm-c-muted` / `cm-c-accent` / `cm-c-accent-fg` / `cm-c-white` | 嵌套图标（`currentColor`）颜色 |
| `cal-l0` ~ `cal-l4`、`cal-today` | 热力图色阶与今日描边 |
| `achv-locked` | 未解锁成就整格半透明 |

预设的具体色值见 `palette.ts` 的 `SCHEMES`；`transparent` 与 `github` 同色但背景为 `none`、不画色带。
指定 `accent` 时：`accentFg` 按主色亮度在 `#0d1117` / `#ffffff` 中选，热力图色阶改为从底色到主色逐级加深。

**双版不重排版**：同一张卡的 light / dark 只换颜色表，几何完全相同，因此高度一致，
README 用 `<picture>` 切换时不会跳动。

## 两条硬性约定

**1. 必须显式声明高度（`data-height`）**

```ejs
<g class="plugin-x" data-height="<%= height %>">
```

高度契约的前提是片段实际占用高度与插件声明一致（本项目不引入 Puppeteer 实测）。
所有坐标都按 `height` 内的固定行高排布：`top=8` 的头部 24px、`y=32` 起的正文，
行距/块高常量与插件里的 `height(data)` 一一对应，改动时两处要一起改。

**2. 宽度需自行把控**

可用宽度是 `innerWidth`（默认 358，**设计单位**）。超出不会裁切，但会盖到右列或相邻字段；
变宽后依赖 `innerWidth` 计算，不要写死 358。输出宽度变化只影响整体缩放（`scale`），
需要按绝对像素排布的细节（上游 480px 下的 13px 计数行、10px 日期）用 `h.px(值, scale)` 换算。

## 空头像

头像来自 API；当 `avatar` 为空或等于占位图（`utils.PLACEHOLDER`）时不再画灰色人形，
而是画一个主色圆 + 姓名首字母 monogram（`base-monogram` / `base-monogram-text`，文字色 `accent-fg`）。
头像区从 96px 缩到 64px，仍在插件声明的 104 区块高度内居中。
