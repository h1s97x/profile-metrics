# 04 · 参数系统

参数分两层：**全局参数**（`src/config.ts`）与**插件参数**（`src/inputs.ts`）。
两者共享同一套环境变量读取原语，但错误处理策略**刻意不同**。

## 环境变量来源

CNB 插件规范：流水线 `settings` 中的 key 会转为大写并加 `PLUGIN_` 前缀后以环境变量注入。

GitHub Actions 上没有 `settings`，由 `action/run.sh` 把 Action 输入项（`INPUT_*`）翻译成同一套
`PLUGIN_*` 变量，因此两个平台共用同一份参数解析（见 [运行与部署](./11-run-and-deploy.md)）。

```yaml
settings:
  username: h1s97x          # -> PLUGIN_USERNAME
  plugins: base, calendar   # -> PLUGIN_PLUGINS
  calendar_limit: 26        # -> PLUGIN_CALENDAR_LIMIT（插件参数）
```

---

## `src/config.ts` —— 全局参数

### 读取原语

| 函数 | 行为 | 边界处理 |
| --- | --- | --- |
| `string(key, fallback?)` | 读字符串 | 未设置**或空串** → `fallback` |
| `number(key, fallback?)` | `Number()` 转换 | 空串也要回落（`Number("")` 是 0，会让宽度变成 0）；非有限数 → `fallback` |
| `boolean(key, fallback = false)` | `TRUE = /^(?:true\|on\|yes\|1)$/i`，`FALSE = /^(?:false\|off\|no\|0)$/i` | 无法识别 → `fallback` |
| `array(key, fallback = [])` | 按英文逗号切分 | 去空白 + 过滤空项 |
| `object<T>(key, fallback)` | `JSON.parse` | 解析失败 / 非对象 → `fallback` |

### `loadConfig(): Config`

| 参数 | 环境变量 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `platform` | `PLUGIN_PLATFORM` | `cnb` \| `github` | 按环境变量推断 | 决定数据源适配器、凭据回落链与服务地址；见下方「平台检测」 |
| `username` | `PLUGIN_USERNAME` | string | CNB：`CNB_BUILD_USER` → `CNB_REPO_SLUG` 的 owner → `""`；GitHub：`GITHUB_REPOSITORY` 的 owner → `GITHUB_ACTOR` → `""` | 目标用户名；为空时入口抛错 |
| `token` | `PLUGIN_TOKEN` | string | CNB：`CNB_TOKEN` → `""`；GitHub：`GITHUB_TOKEN` → `GH_TOKEN` → `""` | 流水线内置临时令牌可直接用；GitHub 侧读完整贡献数据需自备 classic PAT |
| `endpoint` | `PLUGIN_ENDPOINT`（平台变量兜底） | string | CNB：`CNB_API_ENDPOINT` → `https://api.cnb.cool`；GitHub：`GITHUB_API_URL` → `https://api.github.com` | REST 服务地址；GitHub Enterprise 形如 `https://<host>/api/v3` |
| `graphqlEndpoint` | `PLUGIN_GRAPHQL_ENDPOINT` | string | `GITHUB_GRAPHQL_URL` → `https://api.github.com/graphql` | 仅 GitHub 平台使用；Enterprise 形如 `https://<host>/api/graphql` |
| `template` | `PLUGIN_TEMPLATE` | string | `classic` | 由 `listTemplates()` 校验 |
| `plugins` | `PLUGIN_PLUGINS` | array | `["base"]` | 逗号分隔，顺序即渲染顺序；单卡片模式用 |
| `cards` | `PLUGIN_CARDS` | array | `[]` | 多卡片模式的卡片名，顺序即拼图顺序；为空表示单卡片模式 |
| `card_<名>_plugins` | `PLUGIN_CARD_<名>_PLUGINS` | array | `[]` | 该卡片的插件列表 |
| `output` | `PLUGIN_OUTPUT` | string | `profile-metrics.svg` | 单卡片模式的输出文件，相对工作区 |
| `output_dir` | `PLUGIN_OUTPUT_DIR` | string | `profile-metrics` | 多卡片模式的输出目录 |
| `align_height` | `PLUGIN_ALIGN_HEIGHT` | boolean | `true` | 同批卡片统一高度（取最大值，短的补白） |
| `theme` | `PLUGIN_THEME` | string | `light` | `light` / `dark`；不写 `themes` 时只出这一版 |
| `themes` | `PLUGIN_THEMES` | array | `[theme]` | 要产出的主题列表（`light,dark`）：多于一项时每张卡各出一版，文件名加 `-<主题>` 后缀，embed 用 `<picture>` 自动切深色；非法值抛错 |
| `preset` | `PLUGIN_PRESET` | string | `github` | 主题预设：`github` / `tokyonight` / `gruvbox` / `radical` / `transparent`；未知值抛错 |
| `accent` | `PLUGIN_ACCENT` | string | `""`（沿用预设） | 自定义主色 `#rgb` / `#rrggbb`；同时覆盖强调色、主色上的文字色与热力图色阶 |
| `raw_base` | `PLUGIN_RAW_BASE` | string | 自动推算 | 成品目录的对外 raw 地址前缀（如 `https://cnb.cool/<owner>/<repo>/-/git/raw/main/assets/`）；`<picture>` 的深色源只能写绝对地址，自动推算不出时不生成 `<picture>` 并告警。GitHub 平台推算为 `https://raw.githubusercontent.com/<owner>/<repo>/<分支>/<output_dir>/`，PR 的 `refs/pull/*` 拼不出稳定地址（推算为空） |
| `width` | `PLUGIN_WIDTH` | number | `480` | 输出画布宽度，默认取自 `renderer.DEFAULT_WIDTH`（与上游一致）；内容按 390 设计宽排布后整体等比缩放 |
| `padding` | `PLUGIN_PADDING` | number | `16` | 画布内边距，夹到 `[0, 64]` |
| `gap` | `PLUGIN_GAP` | number | `12` | 区块间距，夹到 `[0, 48]` |
| `mock` | `PLUGIN_MOCK` | boolean | `false` | 使用假数据，便于本地无令牌调试 |
| `timeout` | `PLUGIN_TIMEOUT` | number | `15000` | API 超时（毫秒） |

> `username` 的回落链依赖平台内置变量，因此在**个人资料仓库**（`<username>/<username>`）里
> 甚至可以完全不写 `username`。

### 平台检测与按平台取凭据

`PLUGIN_PLATFORM` 显式指定时直接采用（非法值抛错并列出可选值）。不写时按环境变量推断：

1. 存在任一 CNB 变量（`CNB_TOKEN` / `CNB_API_ENDPOINT` / `CNB_REPO_SLUG` / `CNB_BUILD_USER`）→ `cnb`
2. 否则存在任一 GitHub Actions 变量（`GITHUB_ACTIONS` / `GITHUB_REPOSITORY` / `GITHUB_TOKEN` / `GH_TOKEN`）→ `github`
3. 都没有 → 回落 `cnb`（保持既有行为不变）

CNB 变量优先于 GitHub 变量：本地调试时两类变量可能同时存在，优先沿用 CNB 可保证既有默认行为
不被环境里的 GitHub 变量悄悄改掉。

`platform` 只影响三件事：**数据源适配器**（`createApi` / `createGithubApi`）、**默认凭据回落链**、
**默认服务地址**。插件与模板不感知平台名 —— 口径差异由 `Api.capabilities` 表达
（见 [数据层](./05-data-layer.md)），平台名只用于文案（`GitHub` / `CNB`）。

### `loadCards(): Card[]`

输出单位是**卡片**（一张卡 = 一个 SVG）。`cards` 给出顺序，每张卡的插件从
`PLUGIN_CARD_<名>_PLUGINS` 读取：

```typescript
80:87:src/config.ts
function loadCards(): Card[] {
  return array("PLUGIN_CARDS").map(name => {
    if (!CARD_NAME.test(name)) {
      throw new Error(`卡片名 "${name}" 不合法：只允许字母数字与 . _ -，且不能以符号开头（它同时用作输出文件名）`)
    }
    return { name, plugins: array(`PLUGIN_CARD_${normalize(name)}_PLUGINS`) }
  })
}
```

两个决定：

- **用扁平环境变量而非 JSON**：CNB 的 `settings` 是 key→`PLUGIN_*` 的扁平映射，
  嵌套对象的序列化方式依赖平台实现、本地无法验证；扁平字符串则一定有定义。
- **卡片名非法直接抛错**：它是布局参数里唯一会抛错的 —— 写错会把文件写到目录之外，
  属于「必须立刻知道」而非「夹一下就行」。

未配置 `cards` 时返回空数组，入口据此退回单卡片模式（`plugins` + `output`），
旧配置无需改动。

### 为什么布局参数「夹取」而插件参数「报错」

```typescript
56:64:src/config.ts
/**
 * 全局参数不做报错，而是夹到合法区间后回落 —— 与插件参数（报错并列出全部参数）不同。
 * 理由：插件参数是用户显式指定的配置项，写错需要立刻知道；
 * 布局参数是锦上添花的微调，夹一下即可，为此中断整张卡片不值得。
 */
const clamp = (value: number | undefined, { min, max, default: fallback }: LayoutSpec): number => {
```

取值非法（如 `PLUGIN_PADDING=wide`）时回落到默认值而非抛错。

---

## `src/inputs.ts` —— 插件参数

借鉴 `metadata.yml` 的「单一事实来源」思想 —— **一处声明驱动多处产物**：

```
inputs 声明 ──┬──> 运行时解析与校验（src/inputs.ts）
              └──> 文档参数表（npm run docs / scripts/docs.ts）
```

参数直接由环境变量注入，没有静态声明文件需求，
因此用 TS 对象，**省掉构建步骤与 YAML 解析依赖**。

### 环境变量命名

`PLUGIN_<插件名>_<参数名>`，`normalize` 只保留字母数字，其余归一为下划线：

```typescript
19:20:src/inputs.ts
/** 环境变量名只保留字母数字，其余归一为下划线 */
const normalize = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, "_")
```

例：`base` 插件的 `inline_avatar` → `PLUGIN_BASE_INLINE_AVATAR`。

### `pluginOptions(plugin, env = process.env): Record<string, any>`

流程：

1. 遍历插件 `inputs`，拼出 `envKey = PLUGIN_<NAME>_<KEY>` 并记入 `seen`
2. 未设置或空串 → 取 `spec.default`；否则 `coerce()` 类型转换
3. `validate()` 校验枚举 / 范围
4. 扫描该插件命名空间下**未被声明**的环境变量 → 打印警告并忽略

```typescript
91:101:src/inputs.ts
    const value = (raw === undefined || raw === "") ? spec.default : coerce(raw, spec, key)
    validate(value, spec, key)
    options[name] = value
  }

  // 拼写错误提示：插件命名空间下出现未声明的参数
  const unexpected = Object.keys(env).filter(key => key.startsWith(prefix) && !seen.has(key))
  if (unexpected.length) {
    console.warn(`[profile-metrics] 插件 ${plugin.name} 收到未声明的参数，已忽略: ${unexpected.join(", ")}`)
```

### `coerce(raw, spec, key)`

| `type` | 行为 | 失败 |
| --- | --- | --- |
| `number` | `Number(raw)` | 非有限数 → 抛 `key 需要数字，收到 "raw"` |
| `boolean` | 匹配 `TRUE` / `FALSE` 正则 | 无法识别 → 抛 `key 需要布尔值，收到 "raw"` |
| `array` | 逗号切分、去空白、过滤空项 | — |
| 其他（含 `string`） | 原样返回 | — |

### `validate(value, spec, key)`

| 情况 | 行为 |
| --- | --- |
| `array` 且声明了 `values` | 逐元素校验，任一非法 → 抛 `key 含有无效项: "x"（可选: ...）` |
| 声明了 `values`（非数组） | 不在枚举内 → 抛 `key 取值无效: "x"（可选: ...）` |
| `number` 且声明 `min` / `max` | 越界 → 抛 `key 不能小于 N` / `key 不能大于 N` |
| `undefined` / `null` | 直接通过 |

**校验在解析期完成，错误尽可能早暴露。** 抛出的异常会被 `index.ts` 的 `allSettled` 隔离为
该插件的 warning，并打印该插件支持的全部参数：

```
[profile-metrics] 插件 calendar 失败: calendar.metric 取值无效: "bogus"（可选: commits, pr, issues, score, all）
[profile-metrics] calendar 参数: PLUGIN_CALENDAR_LIMIT (number, 默认: 0); PLUGIN_CALENDAR_METRIC (string, 默认: "commits")
```

### `cardEnv(cardName, env = process.env)`

多卡片模式下，同一插件在不同卡片里可能需要不同参数。覆盖链是
**卡片 > 全局 > `inputs` 默认值**：

```
PLUGIN_CARD_<卡片>_<插件>_<参数>  →  PLUGIN_<插件>_<参数>  →  spec.default
```

```typescript
115:127:src/inputs.ts
export function cardEnv(cardName: string, env: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  const prefix = `PLUGIN_CARD_${normalize(cardName)}_`
  const layered: Record<string, string | undefined> = { ...env }

  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith(prefix)) continue
    if (value === undefined || value === "") continue
    layered["PLUGIN_" + key.slice(prefix.length)] = value
  }

  return layered
}
```

返回的是 env 的**副本**（把卡片前缀剥掉后叠加到全局同名参数上），而不是 Proxy ——
`pluginOptions` 会扫描 `Object.keys(env)` 找该插件命名空间下的拼写错误，
副本上 `PLUGIN_CARD_X_CALENDAR_*` 不以 `PLUGIN_CALENDAR_` 开头，因此不会被误报为拼错的键。

空串视为「未设置」：否则 `card_x_calendar_limit: ""` 会把全局值抹成默认值。

### `describeInputs(plugin): string[]`

列出插件支持的参数，用于错误信息：

```
PLUGIN_BASE_INLINE_AVATAR (boolean, 默认: true)
PLUGIN_BASE_SECTIONS (array, 默认: ["avatar","stats"])
```

---

## `scripts/docs.ts` —— 参数表生成器

从插件的 `inputs` 生成 Markdown 表格，回填到各插件 README 的
`<!--options-->` 与 `<!--/options-->` 之间。

| 用法 | 行为 |
| --- | --- |
| `npm run docs`（`node scripts/docs.ts`） | 生成并写回 README |
| `npm run docs:check`（`--check`） | 只校验；有过期项则打印清单并 `process.exit(1)` |

### 关键函数

| 函数 | 作用 |
| --- | --- |
| `normalize(text)` | 与 `src/inputs.ts` 的同名函数保持一致，保证环境变量名不漂移 |
| `formatDefault(value)` | `undefined → "—"`；字符串加引号；其余加反引号 |
| `renderOptions(plugin)` | 生成表格；无 `inputs` 时输出 `_该插件没有可配置参数。_` |
| `replaceBlock(content, rendered)` | 替换两个标记之间的内容；缺少标记则抛错 |
| `main()` | 遍历 `registry`，逐个插件读 README → 替换 → 写回 / 报错 |

> 脚本只依赖 Node 内置模块（不 import ejs 之外的东西，也不装依赖），
> 因此 CI 里 `docs check` 阶段无需 `npm ci`，失败返回很快。

### 维护约定

改了 `inputs` 后**必须**运行 `npm run docs`，否则 CI 的 `docs check` 会失败并阻止发布镜像。
参数表由脚本填充，**请勿手改**（改了也会被覆盖）。

---

## 相关文档

- [插件体系（各插件 inputs）](./07-plugin-system.md)
- [测试与 CI](./10-testing-and-ci.md)
- [运行与部署](./11-run-and-deploy.md)
