# 插件

每个插件一个目录，自包含代码与文档：

```
src/plugins/<name>/
├── index.ts     插件实现
└── README.md    文档（参数表由 npm run docs 生成）
```

另有 `shared.ts`：多个插件共用的纯函数（当前是日历汇总）。
它不是插件 —— 不进 `registry`，不参与参数解析，也不生成文档。

## 可用插件

| 插件 | 数据源 | 文档 |
| --- | --- | --- |
| `base` | `GET /users/{username}` | [→](./base/README.md) |
| `achievements` | `/users/{username}` + `/calendar` + `/activities` | [→](./achievements/README.md) |
| `activity` | `GET /users/{username}/activities` | [→](./activity/README.md) |
| `calendar` | `GET /users/{username}/calendar` | [→](./calendar/README.md) |
| `contributions` | `GET /users/{username}/calendar` | [→](./contributions/README.md) |
| `groups` | `/users/{username}` + `/users/{username}/groups` | [→](./groups/README.md) |
| `habits` | `GET /users/{username}/calendar` | [→](./habits/README.md) |
| `people` | `GET /users/{username}/followers`、`/following` | [→](./people/README.md) |
| `pinned` | `GET /users/{username}/pinned-repos` | [→](./pinned/README.md) |
| `repositories` | `GET /users/{username}/repos` | [→](./repositories/README.md) |
| `score` | `GET /users/{username}/calendar` | [→](./score/README.md) |
| `stacks` | `GET /users/{username}/repos` | [→](./stacks/README.md) |
| `stars` | `GET /users/{username}/stared-repos` | [→](./stars/README.md) |
| `steam` | Steam Web API（第三方数据源） | [→](./steam/README.md) |
| `streaks` | `GET /users/{username}/calendar` | [→](./streaks/README.md) |

参数以各插件文档为准。

### 多个插件共用同一份数据时

`streaks` / `score` / `habits` / `achievements` 都要从日历算「连续天数 / 月度分布 / 星期分布」。
这类共用口径放在 `shared.ts`，**不要各写一份** —— 最易漂移的是「什么算活跃」，
一旦不一致，卡片上两块数字会互相打架。

## 登记新插件

在 [`index.ts`](./index.ts) 的 `registry` 中注册：

```ts
import repositories from "./repositories/index.ts"

export const registry: Record<string, Plugin> = { base, calendar, pinned, stacks, repositories, streaks }
```

键名即插件名，同时决定：

- 参数前缀：`PLUGIN_<NAME>_<KEY>`
- 模板片段：`src/templates/<template>/partials/<name>.ejs`

登记后请在 `tests/plugins.test.ts` 补用例：取数逻辑、边界（空数据 / 非法参数）、
以及模板是否提供了该插件的片段。

## 插件接口

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `name` | ✅ | 插件名，须与 registry 的键一致 |
| `height(data)` | ✅ | 声明渲染高度（px） |
| `prepare(ctx)` | ✅ | 拉取并整理数据，返回传给模板的对象 |
| `inputs` | | 参数自描述，参数表由此生成 |

`prepare` 的上下文：

| 字段 | 说明 |
| --- | --- |
| `api` | CNB Open API 客户端（`mock: true` 时为假数据源） |
| `config` | 全局参数（username / token / width / timeout 等） |
| `utils` | `formatNumber` / `formatPercent` / `formatDate` / `toDataUri` / `compact` |
| `options` | 本插件参数（已按 `inputs` 解析并校验） |

完整示例见主 README 的[开发插件](../../README.md#开发插件)一节。

## 执行模型

**并发拉取，按声明顺序渲染。** 插件间无数据依赖，`Promise.allSettled` 并发拉取
（总耗时为最大值而非累加和）；渲染仍按 `plugins` 的声明顺序进行，
卡片顺序不因完成快慢而抖动。

**单个插件失败不影响整体。** 失败插件被隔离，其余正常渲染，
失败原因以告警块显示在卡片顶部，并打印到日志。

## 高度契约

每个插件必须声明高度，累加即为总高 —— 本项目不引入 Puppeteer 实测高度。
partial 必须显式写死高度（`style="height:Npx"`）且与 `height(data)` 一致，
否则会出现空白或裁切。

`tests/plugins.test.ts` 会逐插件比对这两个值，改布局常量时这里会立即失败 ——
高度不符只表现为空白或裁切，靠肉眼看不出来。

## 文档维护

改了 `inputs` 后运行：

```bash
npm run docs        # 重新生成参数表
npm run docs:check  # 校验是否过期（CI 用）
```

参数表位于 README 的 `<!--options-->` 与 `<!--/options-->` 之间，由脚本填充，请勿手改。
