# 架构

本文面向**维护者与插件作者**，说明项目如何组织、有哪些设计约定及其原因。
只想知道怎么用，请看 [README](./README.md)。

## 目录

- [目录结构](#目录结构)
- [数据流](#数据流)
- [高度契约（为什么不引入 Puppeteer）](#高度契约为什么不引入-puppeteer)
- [参数系统](#参数系统)
- [执行模型](#执行模型)
- [模板与插件解耦](#模板与插件解耦)
- [与 lowlighter/metrics 的差异](#与-lowlightermetrics-的差异)

## 目录结构

```
src/
├── index.js        主流程：并发拉取插件数据 → 按声明顺序渲染 → 写文件
├── config.js       全局参数解析（PLUGIN_* 环境变量）
├── inputs.js       插件参数解析（PLUGIN_<插件名>_<参数名>）
├── api.js          CNB Open API 客户端（含分页）
├── mock.js         无令牌调试用的假数据源
├── utils.js        数字缩写 / 图片内联 / 占位图
├── renderer.js     EJS 渲染 + 高度累加
├── plugins/        插件，每个一个目录（代码 + 文档）
│   └── README.md   插件总览与接口约定
└── templates/      模板，每个一个目录
    ├── README.md   模板总览
    └── classic/    image.svg.ejs + style.css + partials/<插件名>.ejs

scripts/
└── docs.mjs        从插件 inputs 生成参数表
```

职责边界：

| 模块 | 职责 | 不应包含 |
| --- | --- | --- |
| `config.js` | 全局参数（username / token / width / theme …） | 任何插件专属参数 |
| `inputs.js` | 按插件 `inputs` 解析与校验 | 具体插件的默认值 |
| `api.js` | HTTP 调用与分页 | 数据整理（属插件职责） |
| `renderer.js` | 渲染与高度累加 | 数据获取 |

## 数据流

```
settings → PLUGIN_* 环境变量
              ↓
         config.js 解析全局参数
              ↓
    plugins 并发 prepare()  ← api.js / mock.js
              ↓
     按声明顺序渲染 partial
              ↓
   累加各插件 height 得总高
              ↓
         writeFile(output)
```

三个设计约束贯穿全链路：

1. **参数只在插件里声明一次**（`inputs`），运行与文档都从中派生
2. **数据获取与渲染分离** —— `prepare()` 只管取数与整理，partial 只管呈现
3. **高度由插件声明**，渲染器只做累加

## 高度契约（为什么不引入 Puppeteer）

上游在 `image.svg` 中写死 `height="99999"`，再用 Puppeteer 读取 `#metrics-end`
的 Y 偏移回填真实高度。因为 SVG 在不同 OS / 浏览器下渲染存在差异，
动态高度很难算准（早期用公式估算，常出现大片空白或裁切）。

本项目不做浏览器渲染，改为**高度契约**：每个插件导出 `height(data)`，
其 partial 用内联 `style="height:Npx"` 保证 HTML 实际高度与声明一致，
累加即得精确总高。

```
总高 = 画布上下内边距(16×2)
     + Σ 各插件高度
     + 区块间距(12 × (区块数 - 1))
     + 页脚(24)
```

例：`base(180) + calendar(90)` → `32 + 180 + 12 + 90 + 24 = 338`

| | 引入 Puppeteer | 高度契约 |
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

借鉴上游 `metadata.yml` 的「单一事实来源」思想 —— 一处声明驱动多处产物。
上游需在构建期生成静态 `action.yml` 并驱动 Web 表单，所以用 YAML；
本项目参数直接由环境变量注入，没有静态声明文件需求，因此用 JS 对象，零构建步骤。

```
inputs 声明 ──┬──> 运行时解析与校验（src/inputs.js）
              └──> 文档参数表（npm run docs）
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
渲染仍按 `plugins` 的声明顺序进行，卡片顺序不因完成快慢而抖动。

**单个插件失败不影响整体。**

失败插件被隔离为 rejected 项，其余插件正常渲染；失败原因以告警块显示在卡片顶部，
并打印到日志（含该插件支持的全部参数）。告警块作为一个普通区块参与高度计算。

上游也是这个思路：插件失败被存为 error 值渲染到图顶部，
而不是让整张图消失。

## 模板与插件解耦

模板按**插件名**查找片段（`partials/<插件名>.ejs`），插件不声明自己用哪个 partial。

反过来的设计（插件自带 `partial` 字段）会让插件知道自己被哪些模板渲染 ——
插件与模板耦合，新增模板时要回头给所有插件加字段。

现在新增模板只需提供它支持的插件片段，未提供的插件会报明确错误而非崩溃。
同一个插件在不同模板下可以有完全不同呈现，插件代码不变。

## 与 lowlighter/metrics 的差异

| 维度 | lowlighter/metrics | metrics for CNB |
| --- | --- | --- |
| 数据源 | GitHub GraphQL / REST | CNB Open API（仅 REST） |
| 渲染 | EJS + Puppeteer 实测高度 | 纯 EJS + 高度契约 |
| 参数声明 | `metadata.yml`（构建期生成 `action.yml`） | 插件内 `inputs`（JS 对象，零构建） |
| 插件数据 | GraphQL 查询集中管理 | 每插件自行调用 REST |
| 分发 | GitHub Action + Web 实例 | CNB 流水线插件（Docker 镜像） |

**学到的（已采用）**：metadata 单一事实来源、插件并发执行、
失败隔离并渲染到图上、社区插件分层目录。

**没采用的**：Puppeteer 渲染与后处理管线（svgo / libxmljs2 / PNG 转换）、
GraphQL queries 目录、Web 实例与 express 服务、presets 系统。
原因多为我们的场景不需要 —— 产物已足够小（~45KB），
配置可直接写在 `.cnb.yml` 并用 YAML 锚点复用。

上游主干自 2023-12 起功能冻结（依赖仍由 Dependabot 维护），
因此本项目参考的是其架构决策，而非持续跟进其代码。
