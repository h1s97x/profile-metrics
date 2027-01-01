# 贡献指南

感谢你愿意参与。本项目规模不大，流程尽量简单。

参与本项目即表示你同意遵守[行为准则](./CODE_OF_CONDUCT.md)。

发现安全漏洞请按[安全策略](./SECURITY.md)中的**私有渠道**报告 ——
**不要**开公开 Issue，以免修复前扩大影响。

## 开发环境

需要 Node.js >= 22.18。源码是 TypeScript，但**没有构建步骤** ——
Node 原生支持类型剥离，`node src/index.ts` 可直接运行；类型检查用
`npm run typecheck`（`tsc --noEmit`），它同时会保证代码只使用可剥离的语法。
（运行时还用到原生 `fetch` 与 `AbortSignal.timeout`。）

```bash
git clone <repo>
cd profile-metrics
npm install
```

## 本地验证

大多数改动无需访问令牌：

```bash
# 用假数据渲染
PLUGIN_USERNAME=someone PLUGIN_MOCK=true PLUGIN_OUTPUT=./profile-metrics.svg node src/index.ts

# 指定插件与参数
PLUGIN_USERNAME=someone PLUGIN_MOCK=true \
  PLUGIN_PLUGINS=base,calendar,stacks \
  PLUGIN_STACKS_LIMIT=5 \
  PLUGIN_OUTPUT=./profile-metrics.svg node src/index.ts
```

涉及真实接口的改动需要访问令牌（CNB Open API 必须鉴权）：

```bash
CNB_TOKEN=<your-token> PLUGIN_USERNAME=someone node src/index.ts
```

### 令牌需要什么权限

个人令牌**默认没有任何账号权限**，必须手动勾选。实测各接口所需的 scope：

| scope | 覆盖的接口 | 用于 |
| --- | --- | --- |
| `account-profile:r` | `/users/{username}` | `base` |
| `account-engage:r` | `/calendar`、`/repos`、`/activities`<br>`/pinned-repos`、`/stared-repos`<br>`/followers`、`/following` | `calendar`、`stacks` |

创建入口：`个人设置` → [访问令牌](https://cnb.cool/profile/token) → 添加访问令牌。
**只要这两项，都是只读，不要勾任何 `:rw`。**

> 流水线里的 `CNB_TOKEN` 无需配置 —— 可信事件（含 `crontab`）的内置令牌
> 默认就带这两项，所以 README 说"无需配置令牌"。个人令牌则必须手动勾选，
> 否则连 `base` 插件都会 403。

GitHub 侧（Action 模式）用 classic PAT：`public_repo` + `read:user`（`read:org` 可选）；
`GITHUB_TOKEN` 读不到贡献日历。详见 [运行与部署](./docs/11-run-and-deploy.md#github-侧)。

建议给调试令牌设最短有效期，用完即删。

**不要把令牌贴到 Issue、PR 或聊天记录里。** 一旦出现在这些地方就等同于泄露，
需要立刻去令牌页面删除并重建。需要核对接口结构时，跑下面的命令、
把**脱敏后的输出**贴出来即可，不必分享令牌本身：

```bash
curl -s -H "accept: application/json" -H "Authorization: Bearer $CNB_TOKEN" \
  "https://api.cnb.cool/users/<username>/pinned-repos?page_size=2" | head -c 1200
```

建议顺带验证产物合法：

```bash
python3 -c "import xml.dom.minidom as m; m.parse('profile-metrics.svg')"
```

## 测试

```bash
npm test
```

用 Node 内置的 `node:test`，**不引入 jest 等测试依赖** ——
插件与模板的组合规模不大，内置 runner 足够。

```
tests/
├── helpers.ts      环境隔离、console 捕获、子进程调用等辅助
├── utils.test.ts   工具函数（数字缩写 / 日期 / 头像内联）
├── config.test.ts  全局参数解析与回落
├── inputs.test.ts  插件参数的类型、枚举、范围与拼写检查
├── plugins.test.ts 各插件取数逻辑 + 高度契约
├── renderer.test.ts 渲染与高度累加、HTML 转义
├── cli.test.ts     端到端：子进程跑 src/index.ts
├── github.test.ts  GitHub 适配器（fetch 路由桩，完全离线）
└── docs.test.ts    参数表与 inputs 是否同步
```

几条约定：

- **不访问网络。** 一律用 `src/mock.ts` 或 `makeApi()` 覆盖的假数据源，
  保证离线可跑、结果稳定。
- **端到端用例以子进程运行。** 插件入口读的是环境变量，
  只有真起一个进程才能覆盖参数注入、退出码与 `##[set-output]`。
- **改动插件要同步改高度契约用例。** 该用例比对 `height(data)` 与 partial 根节点声明的高度
  （classic 的 `data-height="N"`、terminal 的 `style="height:Npx"`），不一致即失败。
- **新增插件至少补两条用例**：正常取数与边界（空数据 / 非法参数）。

## 提交前检查

```bash
npm test             # 单元测试 + 端到端测试
npm run typecheck    # 类型检查（tsc --noEmit）
npm run docs:check   # 文档参数表是否过期
```

改动了插件的 `inputs` 后**必须**先运行：

```bash
npm run docs          # 重新生成参数表
```

参数表位于各插件 README 的 `<!--options-->` 与 `<!--/options-->` 之间，
由脚本从 `inputs` 生成，请勿手改 —— 改了也会被覆盖。

根目录的 `action.yml` 由同一个脚本生成（输入项 = 全局参数 + 各插件 `inputs`），
`npm run docs:check` 会一并校验它是否最新。新增或改名插件参数后请重新 `npm run docs`。

## CI 会跑什么

推送与 PR 都会触发 [`.cnb.yml`](./.cnb.yml) 中的三项检查；
推送时检查通过后才会发布镜像。

| 检查 | 作用 | 本地复现 |
| --- | --- | --- |
| `docs check` | 参数表是否与 `inputs` 同步 | `npm run docs:check` |
| `typecheck` | 类型是否正确 | `npm run typecheck` |
| `test` | 单元测试 + 端到端渲染（mock 数据） | `npm test` |

GitHub 侧另有 [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) 跑同样三项检查，
[`.github/workflows/publish.yml`](./.github/workflows/publish.yml) 在推送 `main` 后发布 GHCR 镜像
（`ghcr.io/h1s97x/profile-metrics`），供 Action 拉取。

**注意**：插件失败默认被隔离（只渲染告警块、不影响其他插件、退出码仍为 0），
这是期望的产品行为，但会让 CI 漏掉故障。因此端到端用例额外检查产物中
是否出现告警块 —— 也就是说，本地看到卡片顶部出现告警时，CI 同样会失败。

## 新增插件

1. 建目录 `src/plugins/<name>/`，含 `index.ts` 与 `README.md`
2. 在 `src/plugins/index.ts` 的 `registry` 注册
3. 建模板片段 `src/templates/classic/partials/<name>.ejs`
4. 在插件 README 中放入 `<!--options-->` / `<!--/options-->` 标记，然后 `npm run docs`
5. 在 `src/plugins/README.md` 的插件表中登记
6. 在 `tests/plugins.test.ts` 补用例：取数逻辑、边界（空数据 / 非法参数）、
   partial 是否提供了该插件的片段

插件接口与约定见 [插件总览](./src/plugins/README.md)，
完整示例见主 README 的[开发插件](./README.md#开发插件)一节。

## 三条容易踩的约定

**partial 必须显式声明高度。** 本项目不引入 Puppeteer 实测高度，
总高由各插件声明值累加而来。高度与 partial 实际渲染不一致会出现空白或裁切，
且本地不易察觉。请同时检查：

- `height(data)` 的计算覆盖了所有行高、间距与内边距
- partial 根节点显式声明了高度（classic：`<g class="plugin-…" data-height="N">`；terminal：`style="height:Npx"`），没有用 `auto`

**新增 mock 数据要与真实接口一致。** `src/mock.ts` 用于无令牌调试，
若与真实返回结构不符，会出现"本地正常、线上报错"。例如日历的 key 是 `YYYYMMDD`
且只返回有活动的日期，mock 也遵循了这一点。

**用户可控字段一律用 `<%= %>`,不要用 `<%- %>`。** 产物 SVG 会内嵌 HTML
并展示在 README 里，昵称、bio、仓库名、语言名等都来自 API。
`<%= %>` 会做 HTML 转义，`<%- %>` 不会 —— 用错会引入 SVG 注入。
详见 [SECURITY.md](./SECURITY.md#已考虑到的攻击面)。

## 接口实测优先

CNB Open API 的 swagger 定义与真实返回**存在不一致**，
已多次遇到。例如：

- swagger 定义了仓库的 `language` 字段，实际返回中不存在，真实结构是 `languages` 对象
- 日历接口的 key 在文档里看不出是 `YYYYMMDD`

实现前建议先用实际请求确认结构：

```bash
curl -s -H "accept: application/json" -H "Authorization: Bearer $CNB_TOKEN" \
  "https://api.cnb.cool/users/<username>/repos?page_size=1"
```

发现新的不一致，请在 [README 的接口差异一节](./README.md#已确认的接口差异)补充。

## 提交信息

使用 [Conventional Commits](https://www.conventionalcommits.org/)：

```
feat: 新增 xxx 插件
fix: 修正 xxx 的高度计算
docs: 补充 xxx 文档
refactor: 重构 xxx
perf: xxx 改为并发
chore: 更新依赖
```

一个提交做一件事，便于回溯与 revert。

## 代码风格

延续现有代码的写法即可：TypeScript（仅使用可被类型剥离的语法，不用 enum /
namespace / 参数属性）、ESM、2 空格缩进、不加分号。相对导入需带 `.ts` 扩展名。
注释用中文，重点解释**为什么**而非是什么 —— 尤其是那些踩过坑的地方。

## 提问与讨论

发现接口差异、渲染问题或有新插件想法，都欢迎开 Issue。
提议新插件时建议说明：数据源（哪个接口）、想展示什么、大致的视觉呈现。
