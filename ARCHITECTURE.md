# 架构

本文面向**维护者与插件作者**，说明项目如何组织、有哪些设计约定及其原因。
只想知道怎么用，请看 [README](./README.md)。

## 目录

- [目录结构](#目录结构)
- [数据流](#数据流)
- [高度契约（为什么不引入 Puppeteer）](#高度契约为什么不引入-puppeteer)
- [参数系统](#参数系统)
- [执行模型](#执行模型)
- [测试](#测试)
- [模板与插件解耦](#模板与插件解耦)
- [思路来源](#思路来源)

## 目录结构

```
src/
├── index.ts        主流程：去重取数 → 逐卡渲染 → 等高对齐 → 写 N 张卡片
├── types.ts        跨模块共享的类型（Config / Card / Plugin / InputSpec …）
├── config.ts       全局参数解析（PLUGIN_* 环境变量，含 cards）
├── inputs.ts       插件参数解析（PLUGIN_<插件名>_<参数名>，卡片级可覆盖）
├── api.ts          CNB Open API 客户端（含分页、请求级缓存）
├── github.ts       GitHub 适配器（GraphQL + REST，归一成同一套口径）
├── github-colors.ts linguist 语言色表（REST 不给颜色）
├── http.ts         请求级缓存与调用统计（api.ts / github.ts 共用）
├── mock.ts         无令牌调试用的假数据源
├── utils.ts        数字缩写 / 图片内联 / 占位图
├── renderer.ts     EJS 渲染 + 高度累加
├── embed.ts        README 拼图片段与行间占位图
├── plugins/        插件，每个一个目录（代码 + 文档）
│   ├── shared.ts    多个插件共用的纯函数（当前是日历汇总）
│   └── README.md   插件总览与接口约定
└── templates/      模板，每个一个目录
    ├── README.md   模板总览
    ├── classic/    image.svg.ejs + style.css + partials/<插件名>.ejs
    └── terminal/   同上，命令行风格

scripts/
└── docs.ts         从插件 inputs 生成参数表与 action.yml

action.yml           composite Action 声明（由 scripts/docs.ts 生成，勿手改）
action/run.sh        Action 入口：INPUT_* → PLUGIN_* → 跑容器 → 写 $GITHUB_OUTPUT
.github/workflows/   GitHub 侧 CI 与 GHCR 发布
tests/              node:test 用例：单元测试 + 端到端（子进程跑入口）
tsconfig.json       TypeScript 配置（noEmit，仅做类型检查）
```

源码是 TypeScript，但**没有构建产物**：Node ≥ 22.18 原生支持类型剥离，
`node src/index.ts` 可直接运行；类型只用于开发期的 `tsc --noEmit`（`npm run typecheck`）。


职责边界：

| 模块 | 职责 | 不应包含 |
| --- | --- | --- |
| `config.ts` | 全局参数（username / token / width / theme …） | 任何插件专属参数 |
| `inputs.ts` | 按插件 `inputs` 解析与校验 | 具体插件的默认值 |
| `api.ts` | CNB 的 HTTP 调用与分页 | 数据整理（属插件职责） |
| `github.ts` | GitHub 的 GraphQL / REST 取数与归一 | 数据整理（属插件职责） |
| `http.ts` | 请求级缓存、调用统计、统一报错 | 任何平台专属逻辑 |
| `renderer.ts` | 渲染与高度累加 | 数据获取 |
| `embed.ts` | 拼图片段与占位图 | 任何取数 / 渲染 |
| `types.ts` | 共享类型定义 | 任何运行时代码 |

## 数据流

**输出单位是卡片**：一张卡片 = 一个 SVG。配了 `cards` 就一次产出多张，
每张卡自己声明插件，README 里用 `align=left/right` 拼成两列；
未配置时退回单卡片模式，产物与旧版一致。

```
settings（CNB）或 Action 输入项（INPUT_*）→ PLUGIN_* 环境变量
              ↓
         config.ts 解析全局参数（含 platform / cards）
              ↓
    汇总所有卡片的「插件 + 参数」并去重
              ↓
    并发 prepare()  ← api.ts / github.ts / mock.ts（带请求级缓存）
              ↓
     逐卡按声明顺序渲染 partial
              ↓
   canvasHeight() 量高度 → 等高对齐取最大值
              ↓
    writeFile：每卡一个 SVG + embed.md + 占位图
```

三个设计约束贯穿全链路：

1. **参数只在插件里声明一次**（`inputs`），运行与文档都从中派生
2. **数据获取与渲染分离** —— `prepare()` 只管取数与整理，partial 只管呈现
3. **高度由插件声明**，渲染器只做累加

## 高度契约（为什么不引入 Puppeteer）

常见做法是在 `image.svg` 里写死 `height="99999"`，再用浏览器读取锚点的 Y 偏移回填真实高度 ——
因为 SVG 在不同 OS / 浏览器下渲染存在差异，动态高度很难算准（早期用公式估算，
常出现大片空白或裁切）。代价是要引入整套浏览器渲染栈。

本项目不做浏览器渲染，改为**高度契约**：每个插件导出 `height(data)`，
其 partial 显式声明高度（classic 根元素 `<g class="plugin-…" data-height="N">`，terminal 内联
`style="height:Npx"`），保证实际占用与声明一致，累加即得精确总高。

```
总高 = 画布上下内边距(padding × 2)
     + Σ 各插件高度
     + 区块间距(gap × (区块数 - 1))
     + 页脚(24)
```

`padding` / `gap` 可由全局参数调整（默认 16 / 12），取值范围与默认值由
`renderer.ts` 的 `LAYOUT` 导出，供配置解析、渲染与测试共用同一份常量 ——
此前这些值写死在渲染器里，卡片调宽后内边距却固定，比例会失衡。

例（默认布局）：`base(180) + calendar(90)` → `32 + 180 + 12 + 90 + 24 = 338`

多卡片模式下每张卡先按自身高度渲染，再由 `align_height`（默认开）取同批的**最大值**补白：
高度不够就把画布抬高，容器是顶对齐的，多出来的空间留在底部，内容不会被拉伸。
页脚只给最后一张卡片，因此要在页脚归属确定后再量高度。

| | 浏览器实测高度 | 高度契约（本项目） |
| --- | --- | --- |
| 镜像体积 | ~1GB | ~120MB |
| 渲染耗时 | 秒级 | 毫秒级 |
| 高度 | 浏览器实测，精确 | 插件声明，需自行维护 |
| 输出格式 | 可转 PNG / JPEG / PDF | 仅 SVG |

代价是插件需自行维护高度。若声明高度与 partial 实际高度不符，会出现空白或裁切，
因此两条硬性约定：

- partial 必须显式写死高度，不要用 `auto`
- 高度随内容变化的插件（如日历的格子数），在 `prepare()` 中算好后由 `height(data)` 回读

## 参数系统

参数采用「单一事实来源」—— 一处声明驱动多处产物。
参数直接由环境变量注入，没有静态声明文件需求，因此用 TS 对象，零构建步骤。

```
inputs 声明 ──┬──> 运行时解析与校验（src/inputs.ts）
              ├──> 文档参数表（npm run docs）
              └──> action.yml 的 plugin_<名字>_<参数> 输入项（npm run docs）
```

参数校验在**解析期**完成，错误尽可能早暴露：

| 情况 | 行为 |
| --- | --- |
| 类型错误 | 报错，列出该插件支持的全部参数 |
| 枚举 / 范围越界 | 报错，提示可选值或范围 |
| 未声明的参数（拼写错误） | 打印警告并忽略，不静默生效 |

改了 `inputs` 后必须运行 `npm run docs`，否则 `npm run docs:check` 会失败。

## 执行模型

**并发拉取，按声明顺序渲染。**

插件间无数据依赖，`Promise.allSettled` 并发拉取，总耗时为最大值而非累加和。
渲染仍按声明顺序进行，卡片顺序不因完成快慢而抖动。

多卡片模式下并发的是**去重后的任务**：所有卡片需要的「插件 + 参数」先汇总，
按 `插件名 + 参数 JSON` 去重，同一插件被多张卡用到时只 prepare 一次。
注意不同插件常共用同一个接口（`calendar` / `contributions` / `habits` / `score` / `streaks`
都是 `/users/{u}/calendar`），这种重复由 `src/http.ts` 的请求级缓存兜住
（CNB 与 GitHub 两个实现共用同一份缓存与统计）。

**单个插件失败不影响整体。**

取数与渲染两个阶段都会隔离失败：

| 阶段 | 失败原因 | 处理 |
| --- | --- | --- |
| `pluginOptions()` | 取值非法、类型不符 | 记为 `PlanItem.error` |
| `prepare()` | API 报错、参数非法、数据整理异常 | 记为 rejected 项 |
| `renderPartial()` | 模板语法错误、模板缺少片段 | `try/catch` 捕获 |

失败插件不参与渲染，其余插件正常；失败原因以告警块显示在卡片顶部，
并打印到日志（取数失败还会列出该插件支持的全部参数）。
告警块作为一个普通区块参与高度计算。

多卡片模式下失败只影响**用到该插件的卡片**：参数解析被提到了并发取数之外
（不去重就无从知道哪些卡片能共用一份数据），所以它抛出的错误必须落成一项
而不是中断整轮运行。某张卡的全部插件都失败时，该卡不产出文件。

> 最初只有 `prepare` 阶段被隔离，渲染阶段没有 —— 模板写错会让整个程序崩溃，
> 与"失败不影响整体"的设计不符。是补端到端用例时暴露了这个缺口。

**但这也意味着失败不会反映在退出码上** —— 这是刻意的产品取舍
（宁可出一张带告警的卡片，也不要整张图消失）。因此端到端用例
（`tests/cli.test.ts`）额外检查产物中是否出现告警块，
否则故障会被静默放过。

## 测试

`npm test`，用 Node 内置的 `node:test`，**零测试依赖**。

测试用例同样是 TypeScript，由 Node 原生类型剥离直接执行，无需先编译。
类型正确性另由 `npm run typecheck`（`tsc --noEmit`）把关。

插件与模板的组合规模不大，内置 runner 足够，因此不引入 jest 之类的测试框架，
也不做浏览器截图比对（高度由断言锁定，见下）。

三条策略：

1. **不访问网络。** 取数用例一律用 `src/mock.ts`（或覆盖单方法的假 api），
   离线可跑且结果稳定 —— 真实接口的返回结构已在 README 里记录，
   用 mock 反而能锁定这些约定。
2. **入口用子进程测。** 插件参数靠环境变量注入、结果靠 `##[set-output]` 输出、
   失败靠退出码表达，这些只有真起一个进程才覆盖得到。
3. **高度契约必须有断言。** 高度不符只会表现为空白或裁切，肉眼看不出来，
   因此 `tests/plugins.test.ts` 逐插件比对 `height(data)` 与 partial 根节点声明的高度
   （classic 的 `data-height="N"`、terminal 的 `style="height:Npx"`）。改布局常量时这里会立刻失败。

测试与 CI 的关系：CI 跑 `npm run docs:check`、`npm run typecheck` 与 `npm test`，
冒烟检查已并入端到端用例，不再单独维护一份脚本。

## 模板与插件解耦

模板按**插件名**查找片段（`partials/<插件名>.ejs`），插件不声明自己用哪个 partial。

反过来的设计（插件自带 `partial` 字段）会让插件知道自己被哪些模板渲染 ——
插件与模板耦合，新增模板时要回头给所有插件加字段。

现在新增模板只需提供它支持的插件片段，未提供的插件会报明确错误而非崩溃。
同一个插件在不同模板下可以有完全不同呈现，插件代码不变。

**代价：高度是插件的属性，不是模板的。**

若高度由浏览器实测，模板就能自由增删内容行；本项目高度由插件声明，
于是**同一份数据在两个模板下高度必须一致** ——
`classic` 与 `terminal` 对同样的 4 个插件都渲染出 778，这不是巧合，是约束。

因此新增模板时 partial 要主动适配已有高度：

- 想加内容行，就得压缩其他行的高度（terminal 的日历标题行压到 12px，只放得下 9px 字号）
- 高度随内容变化的区块用 `flex: 1` 填满剩余空间，而不是写死行高

这条约束已由测试双向锁住：同一插件在各模板下**高度一致**（解耦成立）、
**呈现不同**（解耦有意义）。见 `tests/renderer.test.ts`。

## 思路来源

架构思路来自 [lowlighter/metrics](https://github.com/lowlighter/metrics)（MIT）：
参数的单一事实来源、插件并发执行、失败隔离并渲染到图上、社区插件分层目录。

本项目是针对 CNB Open API 的实现：不引入浏览器渲染与后处理管线，
不做 Web 实例与 presets 系统 —— 产物已足够小（~45KB），
配置可直接写在 `.cnb.yml` 并用 YAML 锚点复用。
