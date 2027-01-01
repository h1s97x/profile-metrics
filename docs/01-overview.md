# 01 · 项目总览

## 它是什么

`profile-metrics` 读取某个用户的公开数据，渲染成一张 SVG 卡片（默认 `profile-metrics.svg`），
供用户在个人资料仓库（`<username>/<username>`）的 README 中引用。
同一套插件与模板支持两个数据源：**CNB 流水线插件**与 **GitHub Action**。

```markdown
![profile-metrics](./profile-metrics.svg)
```

典型用法是配置一条定时任务（`crontab: 0 0 * * *`），每天重新生成并提交。

## 边界

- 分发形态是 Docker 镜像：CNB 上作为流水线插件，GitHub 上作为 composite Action（`action.yml`）；
  参数统一由 `PLUGIN_*` 环境变量注入（Action 输入项由 `action/run.sh` 翻译）。
- 产物仅 SVG，不做 PNG / JPEG / PDF 转换（没有引入浏览器渲染）。

## 技术栈

| 层面 | 选择 | 说明 |
| --- | --- | --- |
| 语言 | TypeScript（仅使用可类型剥离的语法） | `enum` / `namespace` / 参数属性均禁用，由 `tsconfig.json` 的 `erasableSyntaxOnly` 保证 |
| 运行 | Node.js ≥ 22.18 原生类型剥离 | `node src/index.ts` 直接运行，**没有构建产物** |
| 类型检查 | `tsc --noEmit`（`npm run typecheck`） | 仅开发期，不产出 JS |
| 模板 | EJS | 唯一运行时依赖 |
| HTTP | 原生 `fetch` + `AbortSignal.timeout` | 无 axios / node-fetch |
| 测试 | `node:test` + `node:assert` | 零测试依赖 |
| 打包 | Docker（`node:22-alpine`） | `npm ci --omit=dev`，镜像 ~120MB |

## 仓库结构

```
profile-metrics/
├── src/
│   ├── index.ts           主流程入口（bin）
│   ├── types.ts           跨模块共享类型（纯类型，无运行时代码）
│   ├── config.ts          全局参数解析（PLUGIN_* 环境变量）
│   ├── inputs.ts          插件参数解析与校验
│   ├── api.ts             CNB Open API 客户端
│   ├── github.ts          GitHub 适配器（GraphQL + REST，归一成同一套口径）
│   ├── github-colors.ts   linguist 语言色表（REST 不给颜色）
│   ├── http.ts            请求级缓存与统计（CNB / GitHub 共用）
│   ├── mock.ts            无令牌调试用的假数据源
│   ├── utils.ts           数字缩写 / 日期 / 图片内联 / 颜色白名单
│   ├── renderer.ts        EJS 渲染 + 高度累加 + 模板发现
│   ├── embed.ts           README 拼图片段与行间占位图
│   ├── plugins/           插件（每插件一个目录：代码 + README）
│   │   ├── index.ts       注册表 registry / resolve / available
│   │   ├── README.md      插件总览与接口约定
│   │   ├── base/
│   │   ├── calendar/
│   │   ├── pinned/
│   │   └── stacks/
│   └── templates/         模板（每模板一个目录）
│       ├── README.md      模板总览
│       ├── classic/       image.svg.ejs + style.css + partials/
│       └── terminal/      同上，命令行风格
├── scripts/
│   └── docs.ts            从插件 inputs 生成参数表与 action.yml（docs / docs:check）
├── action/                GitHub Action 入口脚本（run.sh）
├── action.yml             composite Action 声明（由 scripts/docs.ts 生成）
├── tests/                 node:test 用例（单元测试 + 端到端）
├── wiki/                  本套 Code Wiki 文档
├── Dockerfile             插件镜像（CNB 与 GHCR 共用）
├── .cnb.yml               本仓库自身的 CI（docs:check / typecheck / test / 发布镜像）
├── .github/workflows/     GitHub 侧 CI 与 GHCR 发布
├── tsconfig.json          noEmit，include: src / tests / scripts
└── package.json
```

## NPM 脚本

| 脚本 | 命令 | 作用 |
| --- | --- | --- |
| `typecheck` | `tsc --noEmit` | 类型检查（含 `erasableSyntaxOnly`，保证可类型剥离） |
| `docs` | `node scripts/docs.ts` | 从插件 `inputs` 重新生成参数表（会写文件） |
| `docs:check` | `node scripts/docs.ts --check` | 校验参数表是否过期（CI 用，过期则退出码 1） |
| `test` | `node --test tests/*.test.ts` | 运行全部单元测试与端到端用例 |

## CNB Open API 实测行为

实现新插件前必须知道（均为实测结论，已固化为 `tests/mock.test.ts` 中的断言）：

| # | 结论 | 影响 |
| --- | --- | --- |
| 1 | 仓库接口**不提供语言字节数**，也没有 Linguist 类接口 | 做不出「代码字节占比」，故 `stacks` 按仓库数统计且不叫 `languages` |
| 2 | swagger 定义的仓库 `language` 字段**实际不存在**，语言在 `languages` / `second_languages` 对象里（`{ language, color }`），且可能为空串 | 需按对象取值并过滤空值 |
| 3 | 日历接口**只返回有活动的日期**，且不保证覆盖整年（历史年份可能返回 `{}`） | 缺失日期必须自行补零 |
| 4 | 「有活动」= 任意字段非 0，与 `commit_count > 0` 不等价（存在 `{"score":5,"commit_count":0}`） | 不同 `metric` 口径的活跃天数可能差很多 |
| 5 | `/users/{username}` 的 `avatar` **可能是空字符串** | `toDataUri` 走占位图分支 |
| 6 | `/followers` 与 `/following` 只返回 `nickname` / `username` / `is_following` / `freeze`，**不含 avatar** | 做不出头像墙（除非 N+1 请求） |
| 7 | `/pinned-repos`、`/stared-repos` 与 `/repos` **同构**，额外带 `pinned` / `pinned_time` / `stared` / `star_time` / `access` | 可共用一份仓库结构 |
| 8 | 未置顶 / 未 star 时，时间字段是 `0001-01-01T00:00:00Z` 而非 `null` | 判断状态要用布尔字段，不要用时间是否为空 |
| 9 | `/activities` 的 `commits[].detail` **只有 `path`**，`time` 是数字而非时间戳；`repos[].detail` 比 `/repos` 少 `web_url` 与 `access` | 不能按完整 commit 对象处理 |
| 10 | `/repos` 返回「用户可见仓库」，数量大于用户详情里的 `public_repo_count` | 卡片上显示扫描到的可见仓库数 |

## 思路来源

架构思路来自 [lowlighter/metrics](https://github.com/lowlighter/metrics)（MIT）：
参数的单一事实来源、插件并发执行、失败隔离并渲染到图上。
本项目是针对 CNB Open API 与 GitHub GraphQL / REST 的实现，不引入浏览器渲染，也没有构建步骤；
GitHub 侧的取数分工与 Action 输入项命名对齐上游，差异见 [运行与部署](./11-run-and-deploy.md)。

## 相关文档

- [整体架构](./02-architecture.md)
- [数据层（api / github / mock）](./05-data-layer.md)
- [运行与部署](./11-run-and-deploy.md)
