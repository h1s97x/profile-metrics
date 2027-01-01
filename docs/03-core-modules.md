# 03 · 核心模块

本章覆盖 `src/index.ts`（入口编排）、`src/types.ts`（共享类型）与 `src/utils.ts`（通用工具）。
参数解析见 [04 · 参数系统](./04-configuration.md)，数据获取见 [05 · 数据层](./05-data-layer.md)，
渲染见 [06 · 渲染层](./06-renderer.md)。

---

## `src/index.ts` —— 主流程入口

插件的 `bin` 入口（`"bin": { "profile-metrics": "src/index.ts" }`），也是 Docker 镜像的 `ENTRYPOINT`。

### `main(): Promise<void>`

编排全流程，步骤如下：

| # | 步骤 | 关键调用 | 失败行为 |
| --- | --- | --- | --- |
| 1 | 解析全局参数 | `loadConfig()` | 卡片名非法 → 抛错 |
| 2 | 校验 `username` | — | 抛错：`缺少参数 username：请在 settings 中指定，或使用 CNB 内置变量` |
| 3 | 校验模板 | `listTemplates()` | 抛错：`未知模板 "<name>"（可用: ...）` |
| 4 | 确定卡片 | `selectCards(config)` | 未配置 `cards` → 单卡片模式；卡片都没配插件 → 抛错 |
| 5 | 构造数据源 | `config.mock ? createMockApi() : createApi({...})` | 无令牌时打印 warn |
| 6 | 解析卡片插件与参数 | `resolve` + `pluginOptions(plugin, cardEnv(card))` | 单插件参数错 → 该卡片 warning |
| 7 | 去重后并发取数 | `Promise.allSettled(tasks.map(...))` | 单插件失败 → warning，只影响用到它的卡片 |
| 8 | 逐卡顺序渲染 | `renderPartial({ template, plugin, data })` | 单插件失败 → warning |
| 9 | 校验有可渲染卡片 | — | 抛错：`没有可渲染的卡片（已尝试: ...）` |
| 10 | 量高度 | `canvasHeight(...)` | 等高对齐时取最大值 |
| 11 | 渲染 SVG 外壳 | `renderSvg({..., minHeight})` | — |
| 12 | 写文件 | `fs.mkdir` + `fs.writeFile` | 多卡片模式另写 `placeholder.svg` 与 `embed.md` |
| 13 | 输出流水线变量 | `##[set-output ...]` | — |

「先汇总去重、再逐卡渲染」是多卡片模式的关键：同一插件被多张卡用到时只 prepare 一次，
按 `插件名 + 参数 JSON` 做 key。参数解析因此被提到了并发之外，
它抛出的错误要落成 `PlanItem.error` 而不是中断整轮：

```typescript
48:50:src/index.ts
type PlanItem =
  | { kind: "task"; plugin: Plugin; key: string }
  | { kind: "error"; plugin: Plugin; message: string }
```

### 顶层错误兜底

```typescript
270:275:src/index.ts
main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(`[profile-metrics] 失败: ${message}`)
  console.error(`[profile-metrics] 可用插件: ${available.join(", ")}`)
  process.exit(1)
})
```

### 页脚文本

```typescript
199:199:src/index.ts
  const footer = `Last updated ${new Date().toISOString().slice(0, 19).replace("T", " ")} UTC · profile-metrics for CNB`
```

多卡片模式下只有**最后一张**卡片带页脚：每张都印时间戳，拼在一起会重复 N 遍。
它同时影响高度（非空计 24px），因此等高对齐要在页脚归属确定后再算。

### 输出变量

以 `##[set-output key=value]` 打印，配合流水线 `exports` 导出为环境变量（详见 [11 · 运行与部署](./11-run-and-deploy.md)）：

| 变量 | 含义 |
| --- | --- |
| `svg_path` | 第一张卡片的路径（单卡片模式下同 `output` 参数） |
| `svg_paths` | 全部卡片路径，逗号分隔 |
| `svg_path_<卡片名>` | 每张卡片的路径 |
| `svg_width` | 画布宽度 |
| `svg_height` | 画布高度（等高对齐时为公共高度） |

---

## `src/types.ts` —— 共享类型

**只含类型、不含运行时代码**。各模块用 `import type` 引用，因此不会引入运行时循环依赖，
也不影响 Node 的类型剥离。

### 类型清单

| 类型 | 说明 |
| --- | --- |
| `Card` | 一张卡片：`name`（同时是输出文件名与卡片级参数前缀）+ `plugins` |
| `Config` | 全局参数解析结果（`username` / `token` / `endpoint` / `template` / `plugins` / `cards` / `output` / `outputDir` / `alignHeight` / `theme` / `width` / `padding` / `gap` / `mock` / `timeout`） |
| `PluginConfig` | `Pick<Config, "username" \| "width" \| "timeout">`，即 `prepare` 实际依赖的字段；测试里无需构造 token / plugins 等无关字段 |
| `InputType` | `"string" \| "number" \| "boolean" \| "array"` |
| `InputSpec` | 插件参数声明：`type` / `default` / `values` / `min` / `max` / `description` |
| `Inputs` | `Record<string, InputSpec>` |
| `LayoutSpec` | 布局参数区间 `{ min, max, default }` |
| `RenderTarget<TData>` | 渲染所需最小契约：`{ name, height(data) }` —— **渲染层只依赖这个接口，不认识具体插件** |
| `PluginContext` | `prepare` 的入参：`{ api, config, utils, options }` |
| `Plugin<TData>` | 插件契约：`extends RenderTarget`，加 `inputs?` 与 `prepare()` |
| `Section<TData>` | 渲染产物：`{ html, height, name?, data? }` |

### 关键定义

```typescript
55:73:src/types.ts
/** 渲染所需的最小插件契约：名字 + 声明高度 */
export interface RenderTarget<TData = any> {
  name: string
  height(data: TData): number
}

export interface PluginContext {
  api: Api
  config: PluginConfig
  utils: typeof Utils
  options: Record<string, any>
}

/** 一个插件：自描述参数 + 取数 + 声明高度 */
export interface Plugin<TData = any> extends RenderTarget<TData> {
  name: string
  inputs?: Inputs
  prepare(context: PluginContext): Promise<TData>
}
```

> `InputSpec.values` 对 `array` 类型的语义是「**每个可选元素**」，而非「整个数组的取值」——
> 后者等价于 `values.includes(数组)`，永远为 `false`。`base.sections` 这类多选枚举正是这个场景。

---

## `src/utils.ts` —— 通用工具

以 `* as utils` 整体注入插件上下文，插件可直接调用。

### 函数一览

| 函数 | 签名 | 说明 |
| --- | --- | --- |
| `formatNumber` | `(value: unknown) => string` | 数字缩写（与上游 `format(n)` 同规则）：`1234 → "1.23k"`，单位小写 `k / m / b`，数值部分最多 4 个字符；非数字返回 `"?"`（不返回 NaN） |
| `formatPercent` | `(value: unknown) => string` | 百分比（与上游 `format.percentage` 同规则）：两位小数、去尾零，`40 → "40%"`、`12.5 → "12.5%"` |
| `formatDate` | `(value: string \| number \| Date \| null \| undefined) => string` | 转 en-GB 的 `1 Jan 2027`（按 UTC）；非法输入返回空串（避免模板里出现 `Invalid Date`） |
| `toDataUri` | `(url, { timeout = 10000, headers = {} }) => Promise<string>` | 远程图片转 base64 data URI；失败回退占位图 |
| `safeColor` | `(value: unknown, fallback = "#8b949e") => string` | CSS 颜色白名单校验 |
| `compact` | `<T>(list: readonly T[]) => Array<NonNullable<T>>` | 去除空项 |
| `PLACEHOLDER`（常量） | `string` | 灰底占位头像的 data URI |

### `formatNumber`

```typescript
13:20:src/utils.ts
export function formatNumber(value: unknown): string {
  const n = Number(value)
  if (!Number.isFinite(n)) return "?"
  for (const [unit, base] of [["b", 1e9], ["m", 1e6], ["k", 1e3]] as const) {
    if (n / base >= 1) return `${(n / base).toFixed(2).slice(0, 4).replace(/[.]0*$/, "")}${unit}`
  }
  return String(n)
}
```

规则与上游 lowlighter/metrics 完全一致：**保留两位小数 → 截到 4 个字符 → 剥掉结尾的 `.0`**。
所以它不去尾零（`1.50k` 就是 `1.50k`），也不四舍五入到整数（`123456 → 123k`）——
好处是数值部分宽度可预期，卡片上并排的数字不会忽宽忽窄。

`formatPercent` 用同一套「截断 + 去尾零」思路处理百分比；`formatDate` 走 `Intl.DateTimeFormat("en-GB")`。

### `toDataUri`

把头像内联进 SVG，避免外链失效与跨域问题。四道防线：

1. 空地址 → 占位图
2. `data:` 开头 → 原样返回（mock 头像走这条路，因此离线也不会发请求）
3. `content-type` 非 `image/*` → 占位图（历史上曾误把 190KB 的 HTML 登录页内联进产物）
4. 体积 > 256KB（`MAX_INLINE_BYTES`）→ 占位图

任何异常都被捕获并回退，**绝不抛出**，也绝不把 HTML 错误页内联进 SVG。

### `safeColor`

```typescript
72:87:src/utils.ts
/** 合法 CSS 颜色：#rgb / #rgba / #rrggbb / #rrggbbaa */
const COLOR_PATTERN = /^#[0-9a-fA-F]{3,8}$/
...
export function safeColor(value: unknown, fallback = "#8b949e"): string {
  if (typeof value !== "string") return fallback
  const trimmed = value.trim()
  return COLOR_PATTERN.test(trimmed) ? trimmed : fallback
}
```

**为什么需要单独校验**：语言色来自 API，会被插进 `style="background:..."` 属性。
EJS 的 `<%= %>` 只做 HTML 转义，在 style 属性上下文里**不足以**阻止 CSS 注入 ——
形如 `red;background:url(https://evil/x)` 的值转义后依然是合法的属性内容。
用白名单从源头收窄，比事后转义更可靠。

`pinned` 与 `stacks` 插件在把语言色传给模板前都会调用它。

---

## 安全相关约定

产物是纯 SVG：classic 模板的文字、图标、进度条、徽章全部由 SVG 图元（`text` / `rect` / `circle` / 嵌套 `svg`）拼成，
不再用 `foreignObject` 内嵌 HTML；昵称、bio、仓库名、语言名等都来自 API，写入 `<text>` 前由 `src/svg.ts` 的
`escapeXml` 转义（partial 里通过 `h.text` 等基元统一处理），这是防 SVG 注入的兜底。

| 规则 | 原因 |
| --- | --- |
| 用户可控字段一律用 `<%= %>`（转义），**不要**用 `<%- %>` | `<%- %>` 不转义，会引入 SVG 注入。已验证：用户名写作 `<script>alert(1)</script>` 时产物中被转义为 `&lt;script&gt;` |
| 颜色值必须过 `safeColor` 白名单 | HTML 转义不足以阻止 style 属性内的 CSS 注入 |
| `CNB_TOKEN` 只用于调用 Open API | 不写入产物或日志；错误信息只含状态码与路径，不含请求头 |
| 不执行任何外部命令 | 纯 Node 实现，无 `child_process` 调用、不做浏览器渲染 —— 刻意缩小的攻击面 |

## 相关文档

- [参数系统](./04-configuration.md)
- [数据层](./05-data-layer.md)
- [渲染层](./06-renderer.md)
