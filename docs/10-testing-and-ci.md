# 10 · 测试与 CI

## 运行方式

```bash
npm test          # node --test tests/*.test.ts
npm run typecheck # tsc --noEmit
npm run docs:check # 参数表是否过期
```

用 Node 内置的 `node:test`，**零测试依赖**。测试用例同样是 TypeScript，
由 Node 原生类型剥离直接执行，无需先编译。

插件与模板的组合规模不大，内置 runner 足够，因此不引入 jest 之类的测试框架，
也不做浏览器截图比对（高度由断言锁定，见下）。

---

## 用例清单

```
tests/
├── helpers.ts       环境隔离、console 捕获、子进程调用等辅助（非用例）
├── utils.test.ts    工具函数：数字缩写 / 日期 / 去重 / 头像内联
├── config.test.ts   全局参数解析与回落
├── inputs.test.ts   插件参数的类型、枚举、范围与拼写检查
├── api.test.ts      请求级缓存：同 URL 复用、失败不入缓存、usage 统计
├── github.test.ts   GitHub 适配器：fetch 路由桩覆盖 GraphQL / REST、归一与报错
├── mock.test.ts     mock 数据与真实接口的一致性断言
├── plugins.test.ts  各插件取数逻辑 + 高度契约 + 注册表
├── renderer.test.ts 渲染与高度累加、模板解耦、HTML 转义
├── embed.test.ts    拼图片段：左右并排、行间占位图、落单与单卡
├── cli.test.ts      端到端：子进程跑 src/index.ts（含多卡片模式）
└── docs.test.ts     参数表同步、对外文档占位符、命名一致性
```

### `utils.test.ts`

| 分组 | 覆盖点 |
| --- | --- |
| `formatNumber` | 小于 1000 原样；`k / m / b` 小写缩写；数值部分截到 4 字符并保留尾零（上游规则）；非数字返回 `"?"` 而非 `NaN` |
| `formatPercent` | 去掉小数末尾的 0 与孤立小数点；最多两位小数；非数字返回 `"?"` |
| `formatDate` | ISO 转 en-GB 的 `5 Mar 2024`（按 UTC）；非法 / 空输入返回空串（避免模板里出现 `Invalid Date`） |
| `compact` | 去除空项 |
| `toDataUri` | 空地址 / `data:` 原样 / 远程转 base64 / 非图片响应 / 超限 / 请求失败 —— 后三种都必须回退占位图而不抛异常 |

### `config.test.ts`

`loadConfig` 的解析与回落；`padding` / `gap` 的夹取（越界夹到 `LAYOUT.*.max` / `min`，
非数字回落默认值）。直接用 `LAYOUT` 断言，避免常量漂移。

多卡片相关：`cards` 的顺序与逐卡插件、未配置插件的卡片保留为空列表（由入口跳过）、
卡片名含路径分隔符时抛错、`output_dir` / `align_height` 可覆盖。

### `inputs.test.ts`

`pluginOptions`：类型转换、枚举校验、范围校验、默认值、拼写错误的未声明参数告警；
`describeInputs` 的输出格式。

`cardEnv`：卡片级参数覆盖全局、未覆盖时回落、空串不覆盖、
卡片前缀不会被误报为拼错的参数。

### `mock.test.ts`

把 [接口实测结论](./01-overview.md#cnb-open-api-实测行为) 固化为断言：

- 仓库对象（`/repos` 与 `/pinned-repos`、`/stared-repos` 同构）
- 粉丝 / 关注列表（只有 4 个字段，不含 avatar）
- 活跃详情（`private_score`、`commits[].detail` 只有 path、仓库详情少 `web_url` / `access`）
- 用户信息
- 日历（key 格式、只含有活动日期）

**改 mock 前请先重新核对接口。**

### `plugins.test.ts`

| 分组 | 覆盖点 |
| --- | --- |
| `pinned 插件` | 原样展示不重排、字段整理、`limit`、行高随 `description` 变化、空数据提示行、非法颜色回退、HTML 转义 |
| `插件注册表` | `registry` 键与 `name` 一致、`available`、`resolve` 保序去重、未知插件报错 |
| `高度契约` | **逐模板 × 逐插件**比对 `height(data)` 与 partial 根节点声明的高度（classic `data-height="N"` / terminal `style="height:Npx"`） |
| `base 插件` | 字段整理、`sections` 各组合的高度、重复声明不重复计高、非法项在解析期报错、头像内联开关与失败兜底、缺字段安全默认值、大数字缩写、GitHub 侧三项身份区元信息（接口给了才渲染，缺席时不占行）、元信息按可用宽度流式换行（短项并排、长项独占一行，计数不再被截断） |
| `calendar 插件` | 缺失日期补零、`metric=all` 汇总、非法 metric 在解析期失败、空对象不报错、带连字符的 key、格子自适应、`limit` 限制列数、月份标签重叠时让位给后面的月份、越出右边界的标签不画 |
| `stacks 插件` | 加权统计与空语言过滤、占比之和为 100%、超出 `limit` 合并为 Other |
| `repositories 插件` | `sort` 两种口径、`limit` 截断与 0 表示全部、空数据提示行、HTML 转义、标题总数取用户接口仓库计数（`public_repo_count` → `repo_count` → 列表长度） |
| `activity 插件` | 顶层计数透传、`repos[]` 按 `create_at` 倒序与缺日期兜底、接口返回 `null` |
| `achievements 插件` | 每个目标只出最高档、`locked` 补未达成、进度环口径（下一档 / 到顶 / 未达成）、档位名与实际数值、一个都没达成时不产出徽章、高度随行数变化 |
| `streaks 插件` | 连续两天 → 当前连续为 2、中断则记 0、空日历不报错 |
| `score 插件` | 12 个月分桶与补 0、柱高按占最高月的比例 |
| `habits 插件` | 星期分布 7 天且按活跃分累计、无数据时峰值用占位符、有数据时补事实行并预留一行高度、数据源提供 `languageCommits` 时出语言图（超出 6 格并入 Other）、`languageCommits` 抛错时降级为不出图 |
| `groups 插件` | 列表端点拿不到时退化为计数、端点抛错不拖垮卡片、拿到列表时按 `limit` 截断、用户详情带回 `group_list` 时优先用它且不再打列表端点 |

### `renderer.test.ts`

| 分组 | 覆盖点 |
| --- | --- |
| `listTemplates` | 按目录列出可用模板 |
| `模板与插件解耦` | 同一插件在不同模板下**高度一致**；**呈现不同**；terminal 用等宽字体与 `$` 提示符；terminal 的 stacks 用字符条 |
| `renderPartial` | 缺少片段时给出明确错误而非崩溃；用户可控字段被 HTML 转义 |
| `renderSvg` | 总高公式、单区块无间距 / 无页脚、告警块参与高度计算、无告警不渲染告警块、dark 主题换背景色、产物是完整 SVG |
| `canvasHeight` | 不渲染即可算出高度且与 `renderSvg` 一致；`minHeight` 补高但内容不被拉伸 |

### `embed.test.ts`

| 分组 | 覆盖点 |
| --- | --- |
| `buildEmbed` | 两张卡左右并排、多行之间插占位图（单行不需要）、奇数张时最后一张落单、单张卡不加 `align`、空输入返回空串、占位图是合法且 `preserveAspectRatio="none"` 的 SVG |

### `cli.test.ts`（端到端）

以子进程运行 `src/index.ts`，每次跑在独立临时目录（产物不落进仓库）。

| 分组 | 覆盖点 |
| --- | --- |
| `CLI：成功路径` | 全插件渲染 + `##[set-output]` 与产物一致 + **无告警块**；`theme` / `width` 生效且未启用插件不出现；输出目录不存在时自动创建 |
| `CLI：配置错误` | 未知插件 / 未知模板 / 缺少 username → 退出码 1 并列出可用项 |
| `CLI：插件失败隔离` | 单插件失败时其余照常渲染、退出码仍为 0、出现告警块、日志含失败原因与可用参数；全部失败则不再产出半成品（退出码 1） |
| `CLI：多卡片模式` | 一次运行产出多张 SVG + `embed.md` + 占位图；等高对齐；页脚只出现在最后一张；卡片级参数覆盖生效且失败只影响该卡片；共用插件只取一次数 |

> 插件失败默认被隔离（只渲染告警块、不影响其他插件、退出码仍为 0），这是期望的产品行为，
> 但会让 CI 漏掉故障。因此端到端用例**额外检查产物中是否出现告警块** ——
> 也就是说，本地看到卡片顶部出现告警时，CI 同样会失败。

### `github.test.ts`

用 `stubFetch` 装一个「按 URL / GraphQL 操作名路由」的假 fetch，**不访问网络**，逐项断言归一结果：

| 分组 | 覆盖点 |
| --- | --- |
| `色表` | 语言色数量、常见语言取值、未知 / 空 / null 语言留空 |
| `用户` | 字段映射、缺 `verified` 字段、昵称回落、计数为 0、用户不存在报错、身份区三项元信息（接口给了才写字段，`null` 不写成空串）、团队列表随用户查询一次带回（`nodes` 为空时不写 `group_list`） |
| `报错` | GraphQL `errors`、响应缺 `data`、HTTP 401、REST 404 的错误文案 |
| `日历` | 不传年份按 366 天切片成两次请求、只保留有活动的日期、指定年份的区间边界 |
| `区间总计` | 四项总计的映射 |
| `语言提交分布` | 按仓库主语言累加提交数、只发一次请求、`from` / `to` 为 ISO 时间 |
| `置顶仓库` | `pinnedItems` 的 limit、GraphQL 颜色优先、缺色查表、`NOASSERTION` license、私有仓库、空节点过滤 |
| `仓库列表` | 分页（`per_page` 随剩余量收敛）、排序参数、缺色 / 缺 license 兜底、空列表只请求一次、跳过 `disabled` 的仓库 |
| `Star 与关注` | `star+json` 的 `starred_at`、非包装结构的兜底、粉丝 / 关注映射、缺用户名时走 `/user/...` |
| `活跃详情` | 计数与区间内新建仓库的过滤、`private_score` 恒 0、明细数组留空、按月 / 按天过滤 |
| `能力、缓存与请求头` | `capabilities`、共用缓存只发一次请求、失败不入缓存、无令牌不带 `Authorization`、REST 的 UA 与 API 版本头 |

### `docs.test.ts`

| 分组 | 覆盖点 |
| --- | --- |
| `文档生成器` | 以子进程跑 `scripts/docs.ts --check`，等价于 `npm run docs:check` |
| `对外文档没有遗留的占位符` | `README.md` / `SECURITY.md` / `CODE_OF_CONDUCT.md` / `CONTRIBUTING.md` / `ARCHITECTURE.md` 中不含 `TODO` / `FIXME` / `XXX` / `维护者需补充`；安全与行为准则文档必须提供可用邮箱且无 HTML 注释占位 |
| `仓库更名后的对外标识保持一致` | `package.json` 的 name / bin / description；对外文档与入口不得残留裸用的旧名 `metrics`（`lowlighter/metrics`、`profile-metrics.svg`、`#metrics-end` 除外） |

---

## `tests/helpers.ts` —— 测试辅助

| 导出 | 用途 |
| --- | --- |
| `ROOT` / `CLI` | 仓库根与入口脚本的绝对路径 |
| `cleanEnv(vars)` | 生成一份「清空的 `PLUGIN_*` / `CNB_*` 环境变量 + 指定覆盖值」，避免宿主环境污染 |
| `withEnv(vars, fn)` | 在受控环境下执行 `fn`，结束后恢复（值为 `undefined` 表示删除） |
| `captureConsole(methods, fn)` | 捕获 console 输出（不打印），返回 `{ output, result }` |
| `stubFetch(impl)` | 替换 `globalThis.fetch`，返回还原函数 |
| `fakeResponse(options)` | 最小可用的 `Response` 替身（`ok` / `status` / `type` / `body`） |
| `makeApi(overrides)` | 基于 mock 覆盖部分方法，构造确定性场景 |
| `defaultOptions(plugin)` | 取插件 `inputs` 的默认值，等价于「用户没配任何参数」 |
| `runNode(file, opts)` / `runCli(opts)` | 以子进程运行脚本 / 入口，默认隔离宿主的 `PLUGIN_` / `CNB_` 变量 |
| `parseSetOutput(stdout)` | 解析 `##[set-output key=value]` |
| `dateKey(offsetDays)` | 今天 / 昨天的 `YYYYMMDD`，与日历接口 key 同口径 |

---

## 三条测试策略

1. **不访问网络。** 取数用例一律用 `src/mock.ts`（或覆盖单方法的假 api），离线可跑且结果稳定
   —— 真实接口的返回结构已在 README 里记录，用 mock 反而能锁定这些约定。
2. **入口用子进程测。** 插件参数靠环境变量注入、结果靠 `##[set-output]` 输出、失败靠退出码表达，
   这些只有真起一个进程才覆盖得到。
3. **高度契约必须有断言。** 高度不符只会表现为空白或裁切，肉眼看不出来，
   因此 `tests/plugins.test.ts` 逐插件比对 `height(data)` 与 partial 根节点声明的高度
   （classic 的 `data-height` / terminal 的 `style="height:Npx"`）。改布局常量时这里会立刻失败。

---

## CI（`.cnb.yml`）

本仓库自身的流水线。**与「使用本插件的 `.cnb.yml`」是两回事。**

| 触发 | 阶段 | 内容 |
| --- | --- | --- |
| `push` | `docs check` | `npm run docs:check`（`node:22-alpine`，无需 `npm ci`，失败返回很快） |
| `push` | `typecheck and test` | `npm ci` → `npm run typecheck` → `npm test` |
| `push` | `set docker tag` | 用 `CNB_DOCKER_REGISTRY` / `CNB_REPO_SLUG_LOWERCASE` 拼镜像 tag |
| `push` | `docker build` + `push image` | 检查**全部通过后**才构建并推送镜像 |
| `pull_request` | `docs check` + `typecheck and test` | 只跑检查，快速反馈，**不发布镜像** |

CI 里也不需要编译产物 —— 源码靠 Node 原生类型剥离直接运行。

GitHub 侧另有 `.github/workflows/ci.yml`（push / PR / 手动触发，跑 `docs:check` + `typecheck` + `test`）
与 `.github/workflows/publish.yml`（push `main` 后发布 `ghcr.io/h1s97x/profile-metrics`），
供 Action 拉取镜像；两边检查项保持一致。

### 提交前本地复现

```bash
npm test
npm run typecheck
npm run docs:check
```

改动了插件的 `inputs` 后**必须**先运行 `npm run docs`。

## 相关文档

- [运行与部署](./11-run-and-deploy.md)
- [参数系统（docs 脚本）](./04-configuration.md)
- [整体架构（测试一节）](./02-architecture.md)
