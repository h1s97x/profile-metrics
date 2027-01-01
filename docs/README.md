# profile-metrics · Code Wiki

> 生成 CNB 个人 Profile 数据卡片（SVG）的流水线插件。

本 Wiki 由仓库源码与现有文档整理而成，覆盖：整体架构、模块职责、关键类与函数、依赖关系、插件 / 模板体系、测试与 CI、运行与部署方式。

## 文档地图

| 编号 | 文档 | 内容 |
| --- | --- | --- |
| — | [README.md](./README.md) | 本文，索引与速览 |
| 01 | [项目总览](./01-overview.md) | 定位、技术栈、仓库结构 |
| 02 | [整体架构](./02-architecture.md) | 分层、数据流、执行模型、高度契约、设计约束 |
| 03 | [核心模块](./03-core-modules.md) | 入口 `index.ts`、类型 `types.ts`、工具 `utils.ts` |
| 04 | [参数系统](./04-configuration.md) | `config.ts` 全局参数、`inputs.ts` 插件参数、`scripts/docs.ts` |
| 05 | [数据层](./05-data-layer.md) | `api.ts` CNB Open API 客户端、`mock.ts` 假数据源 |
| 06 | [渲染层](./06-renderer.md) | `renderer.ts`：EJS 渲染、高度累加、模板发现 |
| 07 | [插件体系](./07-plugin-system.md) | 插件接口、注册表、4 个内置插件详解 |
| 08 | [模板体系](./08-templates.md) | 模板目录约定、`classic` / `terminal`、主题变量 |
| 09 | [依赖关系](./09-dependencies.md) | 模块依赖图、外部依赖、运行期依赖 |
| 10 | [测试与 CI](./10-testing-and-ci.md) | `node:test` 用例、测试辅助、CI 流水线 |
| 11 | [运行与部署](./11-run-and-deploy.md) | 本地运行、Docker、CNB 流水线、输出变量、故障排查 |

## 速览

| 项 | 值 |
| --- | --- |
| 包名 | `profile-metrics` |
| 版本 | `0.1.0` |
| 许可证 | MIT |
| 入口 | `src/index.ts`（`bin: profile-metrics`） |
| 模块格式 | ESM（`"type": "module"`），相对导入带 `.ts` 扩展名 |
| 运行时 | Node.js ≥ 22.18（依赖原生 TypeScript 类型剥离，无构建步骤） |
| 唯一运行时依赖 | `ejs` |
| 数据源 | CNB Open API（`https://api.cnb.cool`，默认取 `CNB_API_ENDPOINT`） |
| 产物 | 单文件 SVG（默认 `profile-metrics.svg`） |
| 分发形态 | CNB 流水线插件 Docker 镜像 |

## 一句话架构

> **插件并发取数 → 按声明顺序渲染 → 累加各插件声明的高度 → 写出 SVG**

```mermaid
flowchart LR
  A["settings → PLUGIN_* 环境变量"] --> B["config.ts 解析全局参数"]
  B --> C["plugins 并发 prepare()（api.ts / mock.ts）"]
  C --> D["按声明顺序渲染 partial（renderer.ts）"]
  D --> E["累加各插件 height 得总高"]
  E --> F["writeFile(output)"]
```

## 关键设计取舍

| 取舍 | 选择 | 原因 |
| --- | --- | --- |
| 高度计算 | 插件声明 `height(data)`，渲染器累加 | 不需要浏览器实测，镜像 ~120MB、耗时毫秒级 |
| 参数声明 | 插件内 `inputs`（TS 对象） | 单一事实来源，零构建步骤 |
| 模板与插件 | 按插件名查找 `partials/<name>.ejs` | 插件不知道自己被哪些模板渲染，新增模板无需改插件 |
| 失败处理 | 隔离失败插件，渲染告警块，退出码仍为 0 | 宁可出带告警的卡片，也不要整张图消失 |
| 测试框架 | Node 内置 `node:test` | 规模小、零测试依赖、离线可跑 |
