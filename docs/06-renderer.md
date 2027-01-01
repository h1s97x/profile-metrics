# 06 · 渲染层

`src/renderer.ts` 是渲染层唯一模块，职责三件事：**渲染外壳 SVG**、**渲染插件片段**、**累加高度**。
它只依赖 `RenderTarget` 接口，不认识任何具体插件。

---

## 导出清单

| 导出 | 类型 | 说明 |
| --- | --- | --- |
| `TEMPLATES_DIR` | `string` | `src/templates` 的绝对路径（由 `import.meta.url` 推导） |
| `LAYOUT` | `{ padding: LayoutSpec; gap: LayoutSpec }` | 布局参数区间与默认值，供 `config.ts`、渲染与测试共用 |
| `DEFAULT_WIDTH` | `number` | 默认**输出**宽度（480，与上游一致），配置层与渲染器共用 |
| `DESIGN_WIDTH` / `scaleFor(width)` | `number` / `(number) => number` | 设计坐标系宽度（390）与「输出宽度 → 缩放系数」，定义在 `src/layout.ts`，渲染器转导出 |
| `canvasHeight(options)` | `(CanvasHeightOptions) => number` | 只算高度不渲染，供多卡片对齐「先量后画」 |
| `renderSvg(options)` | `(RenderSvgOptions) => Promise<{ svg, height }>` | 渲染整张卡片 |
| `renderPartial(options)` | `(RenderPartialOptions) => Promise<Section & { name, data }>` | 渲染单个插件片段 |
| `listTemplates()` | `() => Promise<string[]>` | 列出可用模板（读取 `TEMPLATES_DIR` 下的目录） |

### 私有常量

```typescript
10:14:src/renderer.ts
const GAP = 12
const FOOTER_HEIGHT = 24
// 告警块：上下 padding 8*2 + 上下边框 1*2，每行 20px
const WARNING_CHROME = 18
const WARNING_ROW = 20
```

### `LAYOUT`

```typescript
16:24:src/renderer.ts
/**
 * 画布布局的默认值与取值范围，导出给 config.ts 与测试共用 ——
 * 此前这些常量写死在渲染器里，用户调宽卡片后内边距却固定，比例会失衡。
 * 导出而非各自维护，避免「改了默认值忘了改文档/测试」这类漂移。
 */
export const LAYOUT: { padding: LayoutSpec; gap: LayoutSpec } = {
  padding: { min: 0, max: 64, default: 16 },
  gap: { min: 0, max: 48, default: GAP },
}
```

### `DEFAULT_WIDTH` 与设计坐标系

默认**输出**宽度 480，与上游 lowlighter/metrics 的卡片宽度一致，信息密度才能直接对比。

内容并不按输出宽度重排，而是在 390 的**设计坐标系**里排布（插件高度、行距、字号都按设计单位声明），
再由渲染器整体包进 `scale(k)`（`k = width / DESIGN_WIDTH`，见 `src/layout.ts`）等比放大：

- 插件与片段不需要知道输出宽度：`renderPartial` 传给片段的 `width` / `innerWidth` 恒为设计值；
- 需要按绝对像素排布的细节（上游 480px 下的 13px 计数行、10px 日期）用 `h.px(值, scale)` 换算；
- `canvasHeight()` 返回**设计高度**，输出高度 = `ceil(设计高度 × k)`；两个模板共用同一个 `k`，高度仍然一致。

`config.ts` 与 `renderSvg` 共用 `DEFAULT_WIDTH`，避免两处各写一份。

---

## `canvasHeight(options): number`

多卡片并排时要先知道所有卡片的高度才能取最大值；若只能靠 `renderSvg` 的返回值，
就得把每张卡渲染两遍。因此把高度公式单独导出：

```typescript
74:81:src/renderer.ts
  // 告警块视作一个普通区块参与排布，保证间距计算一致
  const blocks: Array<{ height: number }> = [
    ...(warnings.length ? [{ height: warningsHeight(warnings) }] : []),
    ...sections,
  ]
  const bodyHeight = blocks.reduce((total, block) => total + block.height, 0)
    + gap * Math.max(0, blocks.length - 1)
  return Math.ceil(padding * 2 + bodyHeight + (footer ? FOOTER_HEIGHT : 0))
}
```

---

## `renderSvg(options): Promise<{ svg, height }>`

### 入参（`RenderSvgOptions`）

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `template` | `"classic"` | 模板目录名 |
| `sections` | 必填 | `renderPartial` 的产物数组 |
| `width` | `DEFAULT_WIDTH`（480） | **输出**画布宽度；内容按 390 设计宽排布后整体等比缩放 |
| `theme` | `"light"` | `light` / `dark`，决定取预设的哪套配色 |
| `preset` | `"github"` | 主题预设：`github` / `tokyonight` / `gruvbox` / `radical` / `transparent` |
| `accent` | 无 | 自定义主色（`#rgb` / `#rrggbb`），覆盖预设强调色并推导日历色阶 |
| `footer` | `""` | 页脚文本；非空则计入 24px |
| `warnings` | `[]` | 告警文本数组 |
| `padding` | `LAYOUT.padding.default` | 画布内边距 |
| `gap` | `LAYOUT.gap.default` | 区块间距 |
| `minHeight` | `0` | 画布最小高度，用于多卡片等高对齐 |

### 高度公式

```
告警块高度 = warnings.length ? 18 + 20 × warnings.length : 0
区块总高   = Σ 各区块高度 + gap × (区块数 - 1)
自然高度   = ceil(padding × 2 + 区块总高 + (footer ? 24 : 0))
设计高度   = max(自然高度, ceil(minHeight))
输出高度   = ceil(设计高度 × scale)，scale = width / 390
```

`canvasHeight()` 只算到**设计高度**（多卡片对齐用它取最大值）；输出高度由 `renderSvg` 乘缩放系数后返回。

`padding` / `gap` 由 `config.ts` 从 `LAYOUT` 夹取后传入。

`minHeight` 只抬高画布，不拉伸内容：容器是顶对齐的，多出来的空间留在底部。
多卡片模式下它由 `index.ts` 取同批卡片的**最大**高度后传入（`align_height`）。

### 传给外壳模板的变量

| 变量 | 说明 |
| --- | --- |
| `width` / `height` | **输出**画布尺寸（像素） |
| `designWidth` / `designHeight` / `scale` | 设计坐标系尺寸与缩放系数；内容整体包在 `scale(scale)` 组里 |
| `style` | 模板目录下 `style.css` 的原始内容；classic 里带 `{{fg}}` 一类占位符，先经 `applyTokens(css, cssTokens(palette))` 替换成当前配色再内联 |
| `sections` | 各片段 `{ html, height, name, data }` |
| `theme` | `light` / `dark`（根节点 class `theme-<theme>`） |
| `palette` | `resolvePalette({ preset, theme, accent })` 的结果：`preset` / `background` / `fg` / `muted` / `border` / `accent` / `accentFg` / `card` / `track` / `cal[5]` / `bandOpacity` |
| `background` | 画布背景色（`palette.background`，transparent 预设为 `none`） |
| `footer` | 页脚文本 |
| `warnings` / `warningsHeight` | 告警列表与其占用高度 |
| `padding` / `gap` | 布局参数（SVG 坐标全部手工计算，不再有 CSS 变量 `--profile-metrics-gap`） |
| `innerWidth` | **设计坐标系**的内宽 `DESIGN_WIDTH - padding * 2`（默认 358）；告警块与页脚都在缩放组内 |
| `h` | `src/svg.ts` 命名空间：纯 SVG 基元（`text` / `rect` / `circle` / `icon` / `head` / `pill` / `stackLines` 等） |
| `username` | 取 `sections[0]?.data?.login`，用于 `aria-label` |

```typescript
const rendered = await ejs.renderFile(path.join(dir, "image.svg.ejs"), {
  width,
  height,
  designWidth: DESIGN_WIDTH,
  designHeight,
  scale,
  style,
  sections,
  theme,
  footer,
  background: palette.background,
  palette,
  warnings,
  warningsHeight: warningsHeight(warnings),
  padding,
  gap,
  innerWidth: DESIGN_WIDTH - padding * 2,
  h: svg,
  username: sections[0]?.data?.login ?? "",
}, { async: false })
```

> 预设名与强调色不单独传变量：外壳模板只读 `palette.preset` / `palette.accent`（写进根节点 class 与色带渐变）。

> `preset` 未知或 `accent` 非法时 `resolvePalette` 直接抛错（在渲染之前，不做静默回落）。
> 使用 `ejs.renderFile` 的回调式同步模式（`{ async: false }`），因此模板里**不能**用 `await`。

---

## `renderPartial(options): Promise<Section & { name, data }>`

### 查找规则

片段路径由「模板目录 + 插件名」决定：`src/templates/<template>/partials/<插件名>.ejs`。
插件本身**不声明** partial —— 否则插件就得知道自己会被哪些模板渲染，
插件与模板直接耦合，新增模板时要回头改所有插件。

### 高度回读

```typescript
108:109:src/renderer.ts
  const file = path.join(TEMPLATES_DIR, template, "partials", `${plugin.name}.ejs`)
  const height = Number(plugin.height(data)) || 0
```

`height` 由插件 `height(data)` 声明（`Number(...) || 0` 兜底 NaN / undefined）。

### 缺失片段的明确错误

```typescript
  const file = path.join(TEMPLATES_DIR, template, "partials", `${plugin.name}.ejs`)
  const height = Number(plugin.height(data)) || 0
  // 片段在设计坐标系里排布：width / innerWidth 恒为设计值，输出宽度只换算成 scale
  const scale = scaleFor(width)
  const innerWidth = DESIGN_WIDTH - padding * 2

  let html: string
  try {
    html = await ejs.renderFile(file, {
      data,
      height,
      plugin,
      width: DESIGN_WIDTH,
      padding,
      innerWidth,
      scale,
      h: svg,
    }, { async: false })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`模板 "${template}" 未提供 ${plugin.name} 的渲染片段（缺少 partials/${plugin.name}.ejs）`)
    }
    throw error
  }
```

`ENOENT` 转成可读错误（会被 `index.ts` 隔离为该插件的 warning），其他错误（模板语法等）原样抛出。

### 传给片段的变量

| 变量 | 说明 |
| --- | --- |
| `data` | 插件 `prepare()` 的返回值 |
| `height` | 插件 `height(data)` 的结果 |
| `plugin` | 插件模块本身（可访问 `name`、`inputs` 等） |
| `width` / `padding` | **设计**宽度（恒为 `DESIGN_WIDTH` = 390）与内边距 |
| `innerWidth` | `DESIGN_WIDTH - padding * 2`，片段可用的横向宽度（默认 358，设计单位） |
| `scale` | 输出宽度 / 设计宽度；按绝对像素排布的细节用 `h.px(值, scale)` 换算 |
| `h` | `src/svg.ts` 命名空间：纯 SVG 基元（`text` / `rect` / `head` / `fitText` 等） |

---

## `listTemplates(): Promise<string[]>`

读取 `src/templates` 下的**一级目录**即模板名。新增模板只需建目录，无需登记。

```typescript
124:127:src/renderer.ts
export async function listTemplates(): Promise<string[]> {
  const entries = await fs.readdir(TEMPLATES_DIR, { withFileTypes: true })
  return entries.filter(entry => entry.isDirectory()).map(entry => entry.name)
}
```

---

## 产物结构

`classic` 模板是纯 SVG 图元（无 `foreignObject`），结构如下（节选，行号即时查）：

```ejs
<svg xmlns="..." width="<%= width %>" height="<%= height %>" viewBox="0 0 <%= width %> <%= height %>"
     role="img" aria-label="profile-metrics for <%= username %>"
     class="profile-metrics theme-<%= theme %> preset-<%= palette.preset %>">
  <style><![CDATA[<%- style %>]]></style>
  <defs>
    <linearGradient id="cm-band" ...>…</linearGradient>            <!-- 仅非 transparent 预设 -->
    <clipPath id="cm-card"><rect width="<%= width %>" height="<%= height %>" rx="10" /></clipPath>
  </defs>
  <g clip-path="url(#cm-card)">
    <rect width="<%= width %>" height="<%= height %>" fill="<%= background %>" />
    <rect width="<%= width %>" height="150" fill="url(#cm-band)" />
    <g transform="scale(<%= scale %>)">
      <g transform="translate(<%= padding %>, <%= padding %>)">
        <g class="plugin-warnings" data-height="<%= warningsHeight %>" transform="translate(0, y)">…</g>
        <g class="plugin-section" transform="translate(0, y)"><%- section.html %></g>
        …
        <g class="plugin-footer" transform="translate(0, footerY)">…</g>
      </g>
    </g>
  </g>
  <rect x="0.5" y="0.5" width="<%= width - 1 %>" height="<%= height - 1 %>" rx="9.5" fill="none"
        stroke="<%= palette.border %>" stroke-width="1" />
</svg>
```

关键点：

- 高度**直接写死在**根元素上（`height="<%= height %>"`），由插件声明值累加得出，无需浏览器实测回填
- 根元素、裁剪与背景按**输出像素**；内容包在 `scale(k)` 组里按 390 设计宽排布，整体等比放大
- 外壳先在 EJS 里算好每块的 y 坐标（告警块 + `gap` + 各 `section.height` + `gap`），页脚紧贴最后一块底部，与 `canvasHeight` 公式一致
- 每个插件片段是 `<g class="plugin-<名>" data-height="<N>">`，同样按 `height` 写死几何，由 `renderPartial` 渲染并转义
- 样式经 `<![CDATA[...]]>` 包裹，用 `<%- %>` 原样输出（样式是我们的，非用户可控）
- 根节点 class 带 `theme-<theme>` 与 `preset-<preset>`，配色全部经 CSS 类与 `{{token}}` 替换落地，同一张卡的浅/深两版几何完全相同

`terminal` 模板仍保留 HTML-in-`foreignObject` 外壳（`<section style="height:Npx">`）：
容器 div 写死设计宽度并 `transform: scale(k)`、`transform-origin: 0 0`，因此与 classic 一样是「设计坐标系 + 整体缩放」。

## 相关文档

- [模板体系](./08-templates.md)
- [插件体系（高度契约）](./07-plugin-system.md)
- [整体架构（高度契约）](./02-architecture.md)
