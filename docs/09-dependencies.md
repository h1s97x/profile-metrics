# 09 · 依赖关系

## 外部依赖

### 运行时依赖

| 包 | 版本 | 用途 | 使用者 |
| --- | --- | --- | --- |
| `ejs` | `^3.1.10` | 模板渲染（`ejs.renderFile`） | 仅 `src/renderer.ts` |

**整个项目只有一个运行时依赖。** 这是刻意取舍：依赖越少，作为在他人构建环境中运行的
流水线插件，攻击面与体积都越小（镜像 ~120MB）。

### 开发依赖

| 包 | 版本 | 用途 |
| --- | --- | --- |
| `@types/ejs` | `^3.1.5` | EJS 类型 |
| `@types/node` | `^24.13.4` | Node 类型 |
| `typescript` | `^7.0.2` | 仅用于 `tsc --noEmit`（`npm run typecheck`） |

Docker 构建用 `npm ci --omit=dev`，因此运行时镜像里没有 TypeScript 与类型包。

### 平台能力（无依赖）

| 能力 | 用途 |
| --- | --- |
| Node ≥ 22.18 类型剥离 | 直接运行 `.ts` 源码，无构建步骤 |
| 原生 `fetch` | HTTP 请求 |
| `AbortSignal.timeout` | 请求超时 |
| `node:fs/promises`、`node:path`、`node:url` | 文件、路径、`import.meta.url` |
| `node:test`、`node:assert` | 测试（零测试依赖） |
| `node:child_process`（`spawnSync`） | 端到端用例以子进程跑入口 |

---

## 模块依赖图

```mermaid
graph TD
  IDX["src/index.ts<br/>（入口 / bin）"] --> CFG["config.ts"]
  IDX --> INP["inputs.ts"]
  IDX --> API["api.ts"]
  IDX --> MOCK["mock.ts"]
  IDX --> UTILS["utils.ts"]
  IDX --> REG["plugins/index.ts"]
  IDX --> REN["renderer.ts"]
  IDX --> EMB["embed.ts"]
  IDX --> TYPES["types.ts（type-only）"]

  CFG --> REN
  CFG --> INP
  CFG --> TYPES
  INP --> TYPES
  REN --> TYPES
  MOCK --> API
  TYPES --> API
  TYPES --> UTILS

  REG --> TYPES
  REG --> PBASE["plugins/base"]
  REG --> PCAL["plugins/calendar"]
  REG --> PPIN["plugins/pinned"]
  REG --> PSTK["plugins/stacks"]

  PBASE --> TYPES
  PCAL --> TYPES
  PCAL --> API
  PPIN --> TYPES
  PSTK --> TYPES

  DOCS["scripts/docs.ts"] --> REG
  DOCS --> TYPES

  TESTS["tests/*.test.ts"] --> IDX
  TESTS --> REN
  TESTS --> CFG
  TESTS --> INP
  TESTS --> UTILS
  TESTS --> MOCK
  TESTS --> REG
```

> `types.ts` 被多处引用，但全部是 `import type`，编译后被完全剥离，**不产生运行时依赖**，
> 也不会形成循环依赖 —— 这是 `types.ts` 只放类型的原因。

## 逐模块依赖表

| 模块 | 内部依赖 | 外部 / Node 依赖 |
| --- | --- | --- |
| `src/index.ts` | `config` `inputs` `api` `mock` `utils` `plugins/index` `renderer` `embed` `types`(type) | `node:fs/promises` `node:path` |
| `src/config.ts` | `inputs`（`normalize`） `renderer`（`LAYOUT`、`DEFAULT_WIDTH`） `types`(type) | — |
| `src/inputs.ts` | `types`(type) | — |
| `src/embed.ts` | — | — |
| `src/api.ts` | — | 原生 `fetch`、`AbortSignal` |
| `src/mock.ts` | `api`(type) | `node:buffer`（`Buffer`） |
| `src/utils.ts` | — | 原生 `fetch`、`Buffer` |
| `src/renderer.ts` | `types`(type) | `ejs` `node:fs/promises` `node:path` `node:url` |
| `src/types.ts` | `utils`(type) `api`(type) | — |
| `src/plugins/index.ts` | `types`(type) + 15 个插件 | — |
| `src/plugins/shared.ts` | `api`(type) | — |
| `src/plugins/steam/index.ts` | `client` `mock` `types`(type) | 原生 `fetch` |
| `src/plugins/steam/client.ts` | — | 原生 `fetch`、`AbortSignal` |
| `src/plugins/base/index.ts` | `types`(type) | — |
| `src/plugins/calendar/index.ts` | `api`(type) `types`(type) | — |
| `src/plugins/pinned/index.ts` | `types`(type) | — |
| `src/plugins/stacks/index.ts` | `types`(type) | — |
| `src/plugins/repositories/index.ts` | `types`(type) | — |
| `src/plugins/activity/index.ts` | `api`(type) `types`(type) | — |
| `src/plugins/achievements/index.ts` | `shared` `layout` `types`(type) | — |
| `src/plugins/streaks/index.ts` | `shared` `types`(type) | — |
| `src/plugins/score/index.ts` | `shared` `types`(type) | — |
| `src/plugins/habits/index.ts` | `shared` `types`(type) | — |
| `src/plugins/groups/index.ts` | `types`(type) | — |
| `scripts/docs.ts` | `plugins/index` `types`(type) | `node:fs/promises` `node:path` `node:url` |
| `tests/*.test.ts` | `helpers` + 被测模块 | `node:test` `node:assert` `node:child_process` |

## 两处值得注意的依赖边

**1. `config.ts → renderer.ts`**

`config.ts` 从渲染器导入 `LAYOUT`，用于把 `padding` / `gap` 夹到合法区间。
看似「参数层依赖渲染层」有点反直觉，但这样布局常量只有一份定义，
避免了「改了默认值忘了改文档 / 测试」的漂移。测试也直接从 `renderer.ts` 取 `LAYOUT` 断言。

**2. `mock.ts → api.ts`（仅类型）**

mock 用 `api.ts` 导出的 `Repo` / `ApiUser` / `Calendar` 等类型来约束自己的返回结构，
保证假数据与真实结构不会各自漂移。

## 依赖方向原则

- **自上而下**：入口 → 参数 / 数据 / 插件 / 渲染
- **渲染层不认识插件**：只依赖 `RenderTarget`（`name` + `height`）
- **插件不认识模板**：片段按插件名查找，插件不声明 partial
- **数据层不做整理**：`api.ts` 只做 HTTP 与分页，数据整理是插件职责

## 相关文档

- [整体架构（职责边界）](./02-architecture.md)
- [项目总览（技术栈）](./01-overview.md)
