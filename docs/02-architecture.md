# 02 · 整体架构

## 分层

```
┌──────────────────────────────────────────────────────────────┐
│ 入口层   src/index.ts        编排：校验 → 去重取数 → 逐卡渲染 → 写盘  │
├──────────────────────────────────────────────────────────────┤
│ 参数层   config.ts            全局参数（PLUGIN_*）                 │
│          inputs.ts            插件参数（PLUGIN_<插件>_<参数>）      │
├──────────────────────────────────────────────────────────────┤
│ 数据层   api.ts               CNB Open API 客户端（含分页、超时）   │
│          github.ts            GitHub 适配器（GraphQL + REST）        │
│          http.ts              请求级缓存与统计（两个实现共用）        │
│          mock.ts              同构假数据源（离线 / 无令牌）         │
├──────────────────────────────────────────────────────────────┤
│ 插件层   plugins/<name>/      name + inputs + prepare + height     │
│          plugins/index.ts     注册表与解析                         │
├──────────────────────────────────────────────────────────────┤
│ 拼图层   embed.ts             README 拼图片段、行间占位图             │
│ 渲染层   renderer.ts          EJS 渲染、高度累加、模板发现           │
│          templates/<tpl>/     image.svg.ejs + style.css + partials │
└──────────────────────────────────────────────────────────────┘
```

依赖方向**自上而下**：入口依赖全部，插件只依赖数据层与工具，
渲染层不认识任何具体插件（只认 `RenderTarget` 接口）。

GitHub Actions 上多一层 `action.yml` + `action/run.sh`：把 Action 输入项（`INPUT_*`）翻译成同一套
`PLUGIN_*` 变量后跑容器，入口层与参数层完全复用（见 [运行与部署](./11-run-and-deploy.md)）。

**输出单位是卡片**：一张卡片 = 一个 SVG。配了 `cards` 就一次产出多张，
每张卡自己声明插件，README 里用 `align=left/right` 拼成两列；
未配置时退回单卡片模式，产物与旧版一致。

## 数据流

```mermaid
flowchart TD
  S["settings（.cnb.yml）<br/>或 Action 输入项（INPUT_*）"] -->|"转大写 + PLUGIN_ 前缀"| ENV["PLUGIN_* 环境变量"]
  ENV --> CFG["config.ts · loadConfig()（含 platform 检测）"]
  CFG --> VALID{"username 存在？<br/>模板存在？<br/>插件名合法？"}
  VALID -->|否| FAIL["throw → 退出码 1"]
  VALID -->|是| API["createApi() / createGithubApi() / createMockApi()"]
  API --> CARDS["selectCards()：cards 或单卡片模式"]
  CARDS --> DEDUP["按「插件 + 参数」去重成 tasks"]
  DEDUP --> PREP["Promise.allSettled(tasks.map(prepare))"]
  PREP -->|fulfilled| RP["逐卡 renderPartial()"]
  PREP -->|rejected| W["收集 warning（只影响用到它的卡片）"]
  RP -->|异常| W
  RP --> SEC["每卡 sections[]（html + height）"]
  SEC --> H["canvasHeight()：先量高度"]
  H -->|"align_height：取最大值"| SVG["renderSvg(minHeight)：渲染外壳"]
  W --> SVG
  SVG --> OUT["fs.writeFile：每卡一个 SVG"]
  OUT --> EMB["多卡片另写 placeholder.svg + embed.md"]
  EMB --> SO["##[set-output svg_path(s)/svg_width/svg_height"]
```

### 三个贯穿全链路的设计约束

1. **参数只在插件里声明一次**（`inputs`），运行时解析、校验与文档参数表都从中派生。
2. **数据获取与渲染分离** —— `prepare()` 只管取数与整理，partial 只管呈现。
3. **高度由插件声明**，渲染器只做累加。

## 执行模型

### 并发拉取，按声明顺序渲染

插件间无数据依赖，因此用 `Promise.allSettled` 并发取数，总耗时为**最大值**而非累加和。
`allSettled` 保证结果与入参同序，后续按声明顺序渲染，卡片顺序不因完成快慢而抖动。

多卡片模式下并发的是**去重后的任务**而非「每张卡的插件」：同一插件 + 同一参数只 prepare 一次，
多张卡共用同一份结果。key 取 `插件名 + 参数 JSON`：

```typescript
141:148:src/index.ts
  const entries = [...tasks.entries()]
  const prepared = await Promise.allSettled(
    entries.map(([, task]) => {
      console.log(`[profile-metrics] 插件 ${task.plugin.name} 开始拉取数据`)
      return task.plugin.prepare({ api, config, utils, options: task.options })
    }),
  )
  const results = new Map(entries.map(([key], index) => [key, prepared[index]]))
```

> 去重只能消除「同一插件同一参数」的重复。**不同插件常共用同一个接口**
> （`calendar` / `contributions` / `habits` / `score` / `streaks` 都是 `/users/{u}/calendar`），
> 把它们拆到不同卡片仍会各拉一遍。这部分由 `api.ts` 的请求级缓存兜住，
> 参数不同导致 URL 不同时缓存不命中，运行时会提示合并卡片。

### 两阶段失败隔离

| 阶段 | 失败原因 | 处理 |
| --- | --- | --- |
| `prepare()` | API 报错、参数非法、数据整理异常 | `allSettled` 记为 rejected 项 |
| `renderPartial()` | 模板语法错误、模板缺少片段 | `try/catch` 捕获 |

失败插件不参与渲染，其余插件照常；失败原因以**告警块**显示在卡片顶部，并打印到日志
（取数失败还会列出该插件支持的全部参数）。告警块作为一个普通区块参与高度计算。

> 最初只有 `prepare` 阶段被隔离，渲染阶段没有 —— 模板写错会让整个程序崩溃，
> 与「失败不影响整体」的设计不符。是补端到端用例时暴露了这个缺口。

### 失败不反映在退出码上（刻意取舍）

宁可出一张带告警的卡片，也不要整张图消失。代价是 CI 可能漏掉故障，
因此端到端用例（`tests/cli.test.ts`）额外检查产物中**是否出现告警块**。

仅在以下情况抛错并以退出码 1 结束：

- 缺少 `username`
- 未知模板名 / 未知插件名
- 没有任何可渲染的插件

## 高度契约

卡片高度不靠浏览器实测（那需要引入 Puppeteer，镜像体积与耗时都要上一个量级），
而是采用**高度契约**：每个插件导出 `height(data)`，其 partial 显式声明高度（classic 根元素
`<g class="plugin-…" data-height="N">`，terminal 内联 `style="height:Npx"`），
保证实际占用与声明一致，累加即得精确总高。

代价是高度需要自行维护：声明值算错，产物就会出现空白或裁切。

```
总高 = 画布上下内边距(padding × 2)
     + Σ 各插件高度
     + 区块间距(gap × (区块数 - 1))
     + 页脚(24，仅当有 footer)
```

告警块也计入区块数（`warningsHeight = 18 + 20 × 告警条数`，参与间距计算）。

| | 浏览器实测高度 | 高度契约（本项目） |
| --- | --- | --- |
| 镜像体积 | ~1GB | ~120MB |
| 渲染耗时 | 秒级 | 毫秒级 |
| 高度 | 实测，精确 | 插件声明，需自行维护 |
| 输出格式 | 可转 PNG / JPEG / PDF | 仅 SVG |

### 两条硬性约定

1. partial 必须显式写死高度（classic 的 `data-height="N"` / terminal 的 `style="height:Npx"`），**不要用 `auto`**。
2. 高度随内容变化的插件（如日历的格子数），在 `prepare()` 中算好后由 `height(data)` 回读。

### 布局常量

`padding` / `gap` 可由全局参数调整，取值范围与默认值由 `renderer.ts` 的 `LAYOUT` 导出，
供配置解析、渲染与测试共用同一份常量 —— 此前这些值写死在渲染器里，
卡片调宽后内边距却固定，比例会失衡。

| 常量 | min | max | default |
| --- | --- | --- | --- |
| `padding` | 0 | 64 | 16 |
| `gap` | 0 | 48 | 12 |

### 高度计算实例（mock 数据，4 个插件，默认参数）

下表是**设计坐标系**（390 宽）下的高度；默认输出宽度 480 时整卡再乘缩放系数 `480 / 390`。

| 区块 | 高度 | 来源 |
| --- | --- | --- |
| `base` | 203 | `16 + 133(身份区) + 8 + 46(统计区)` |
| `calendar` | 110.375 | `16 + 24(标题) + 14(月份行) + 网格 7 行 + 16(图例)`（格子边长按可用宽度算，mock 下是小数） |
| `pinned` | 226 | `16 + 24(标题) + 3 × (56 + 6)` |
| `stacks` | 292 | `16 + 24(标题) + 18(占比条 8 + 间距 10) + 9 × (24 + 2)`（8 项 + Other） |
| **区块小计** | **831.375** | |
| 间距 | 36 | `gap 12 × (4 - 1)` |
| 画布内边距 | 32 | `padding 16 × 2` |
| 页脚 | 24 | |
| **总高** | **924** | 设计高度，`classic` 与 `terminal` 完全相同；输出高度 = `ceil(924 × 480/390)` = 1138 |

## 模板与插件解耦

模板按**插件名**查找片段（`partials/<插件名>.ejs`），插件不声明自己用哪个 partial。

反过来的设计（插件自带 `partial` 字段）会让插件知道自己被哪些模板渲染 ——
插件与模板耦合，新增模板时要回头给所有插件加字段。

**代价：高度是插件的属性，不是模板的。**

若高度由浏览器实测，模板就能自由增删内容行；本项目高度由插件声明，
于是同一份数据在两个模板下**高度必须一致**（实测均为 924，不是巧合，是约束）。

因此新增模板时 partial 要主动适配已有高度：

- 想加内容行，就得压缩其他行的高度（terminal 的日历标题行压到 12px，只放得下 9px 字号）
- 高度随内容变化的区块用 `flex: 1` 填满剩余空间，而不是写死行高

该约束由测试双向锁住：同一插件在各模板下**高度一致**（解耦成立）、**呈现不同**（解耦有意义）。

## 职责边界

| 模块 | 职责 | 不应包含 |
| --- | --- | --- |
| `config.ts` | 全局参数（username / token / width / theme …） | 任何插件专属参数 |
| `inputs.ts` | 按插件 `inputs` 解析与校验 | 具体插件的默认值 |
| `api.ts` | HTTP 调用与分页 | 数据整理（属插件职责） |
| `renderer.ts` | 渲染与高度累加 | 数据获取 |
| `types.ts` | 共享类型定义 | 任何运行时代码 |

## 相关文档

- [核心模块](./03-core-modules.md)
- [渲染层](./06-renderer.md)
- [插件体系](./07-plugin-system.md)
