# profile-metrics

生成 **GitHub / CNB** 个人 Profile 数据卡片（SVG），思路源自
[lowlighter/metrics](https://github.com/lowlighter/metrics)，按 CNB Open API 与 GitHub GraphQL / REST 重写。
同一套插件与模板，两种数据源：CNB 上作为流水线插件运行，GitHub 上作为 Action 运行。

一次运行产出**多张卡片**，每张卡自己挑插件，README 里用 `align=left/right` 拼成两列：

```yaml
main:
  "crontab: 0 0 * * *":
    - stages:
        - name: profile-metrics
          image: docker.cnb.cool/<group>/profile-metrics:latest
          settings:
            username: h1s97x
            themes: light, dark       # 每张卡各出浅/深两版，README 用 <picture> 自动切
            cards: general, repos, social
            card_general_plugins: base, calendar, contributions
            card_repos_plugins: repositories, stacks, pinned
            card_social_plugins: people, stars, achievements
```

> 不配 `cards` 时就退回单卡片模式（`plugins` + `output`），行为与旧版一致。

## 目录

- [快速开始](#快速开始)
- [在 GitHub Actions 上使用](#在-github-actions-上使用)
- [多卡片与拼图](#多卡片与拼图)
- [参数](#参数)
- [输出变量](#输出变量)
- [插件](#插件)
- [平台差异](#平台差异)
- [架构](#架构)
- [开发插件](#开发插件)
- [本地开发](#本地开发)
- [测试](#测试)
- [故障排查](#故障排查)

面向维护者的文档：[ARCHITECTURE.md](./ARCHITECTURE.md)（设计与约定）、
[插件总览](./src/plugins/README.md)、[模板总览](./src/templates/README.md)、
[CONTRIBUTING.md](./CONTRIBUTING.md)。

结构化项目文档：[Code Wiki](./wiki/README.md)（架构、模块职责、关键类与函数、依赖关系、运行方式）。

社区文档：[行为准则](./CODE_OF_CONDUCT.md)、[安全策略](./SECURITY.md)。
发现安全漏洞请**不要**开公开 Issue，参见[报告漏洞](./SECURITY.md#报告漏洞)。

## 快速开始

在个人资料仓库（`<username>/<username>`）新增 `.cnb.yml`：

```yaml
main:
  "crontab: 0 0 * * *":
    - name: generate profile-metrics
      stages:
        - name: profile-metrics
          image: docker.cnb.cool/<group>/profile-metrics:latest
          settings:
            username: h1s97x
            template: classic
            plugins: base, calendar, stacks
            calendar_limit: 26
            calendar_metric: score
            stacks_limit: 6
            theme: dark
            output: profile-metrics.svg
        - name: commit and push
          script: |
            git config user.name cnb
            git config user.email cnb@cnb.cool
            git add profile-metrics.svg
            git diff --quiet --cached || git commit -m "chore: update profile-metrics"
            git push
```

然后在仓库 README 里引用：

```markdown
![profile-metrics](./profile-metrics.svg)
```

要点：

- 定时任务的配置 key 为 `"crontab: <POSIX cron>"`，时区 `Asia/Shanghai`，最小间隔 5 分钟。
- 执行身份是**最后修改该 crontab 配置并推送**的用户。
- 插件容器默认把工作区映射为工作目录，`output` 写相对路径即可落在仓库里。
- 无需配置令牌：流水线内置的 `CNB_TOKEN` 自动生效。

## 在 GitHub Actions 上使用

仓库自带 [`action.yml`](./action.yml)（composite action，输入项命名对齐上游 lowlighter/metrics）。
在个人资料仓库（`<user>/<user>`）新增 `.github/workflows/profile-metrics.yml`：

```yaml
name: profile-metrics

on:
  schedule: [{ cron: "0 0 * * *" }]
  workflow_dispatch:
  push:
    branches: [main]

permissions:
  contents: write

jobs:
  metrics:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: h1s97x/profile-metrics@main
        with:
          token: ${{ secrets.METRICS_TOKEN }}   # classic PAT：GraphQL 必须带令牌
          user: h1s97x
          plugin_base: yes
          plugin_calendar: yes
          plugin_calendar_limit: 26
          plugin_repositories: yes
          plugin_stacks: yes
          output_action: commit
```

要点：

- **令牌**：读公开数据用 classic PAT（`public_repo`、`read:user`），读组织数据再加 `read:org`。
  内置 `GITHUB_TOKEN` 只能读当前仓库，拿它查 `contributionsCollection` 会得到 0 贡献。
- **插件开关与参数**：`plugin_<插件>` 为真值才启用，参数是 `plugin_<插件>_<参数>`
  （如 `plugin_calendar_limit`），命名与上游一致。完整清单见 `action.yml` ——
  它由 `npm run docs` 从插件 `inputs` 生成，改了 `inputs` 忘了重新生成会被 CI 拦下。
- **顺序**：`config_order: calendar,base` 指定顺序，未列出的已启用插件保持声明顺序。
- **多卡片与卡片级参数**：Action 没有逐项声明，走 `config` 兜底 —— 每行一条 `KEY=VALUE`，
  键可省略 `PLUGIN_` 前缀：

  ```yaml
  config: |
    cards=general,repos
    card_general_plugins=base,calendar
    card_repos_plugins=repositories,stacks
    themes=light,dark
  ```

- **产物**：`output_action: commit`（默认）提交并推送 `filename`（默认 `profile-metrics.svg`）
  与 `output_dir`；`none` 只落盘。推送用 `committer_token`（默认 `${{ github.token }}`），需 `contents: write`。
- **镜像**：默认拉 `ghcr.io/h1s97x/profile-metrics:latest`；fork 仓或拉不到时设
  `use_prebuilt_image: false`，改为用 action 目录本地构建。
- **与上游的两处差异**：上游用 `docker run --env-file`，这里用 `-e NAME`（值留在 shell 环境里，
  不进 argv），因此多行 `config` 也能传；上游没有声明 `outputs`，本项目同样只把容器输出的
  `##[set-output k=v]` 翻译进 `$GITHUB_OUTPUT`。
- **暂不支持的上游输入项**：`repo`、`markdown*`、`output_action: pull-request | gist`、`committer_gist`、
  `optimize`、`setup_community_templates`、`query`、`extras_css` / `extras_js`、`github_api_*`、
  `retries*`、`clean_workflows`、`delay`、`quota_required_*`、`notice_releases`、
  `plugins_errors_fatal`、`debug*`、`verify`、`dryrun`、`experimental_features` 以及 `config_order` 之外的 `config_*`。
  需要时用 `config` 传对应的 `PLUGIN_*` 变量。

## 多卡片与拼图

一张长卡片会把所有区块纵向堆到底，内容一多就很难看。上游的做法是**分成多张独立的卡片**，
每张 ~480px（与上游一致），在 README 里两两并排拼成两列 —— 想看什么就配什么插件。

```yaml
- name: profile-metrics
  image: docker.cnb.cool/<group>/profile-metrics:latest
  settings:
    username: h1s97x
    themes: light, dark
    preset: github
    cards: general, repos, social, habits
    card_general_plugins: base, calendar, contributions
    card_repos_plugins: repositories, stacks, pinned
    card_social_plugins: people, stars, achievements
    card_habits_plugins: habits, score, streaks
    # 同一插件在不同卡片里可以要不同的参数
    card_general_calendar_limit: 26
  exports:
    svg_paths: SVG_PATHS
- name: commit and push
  script: |
    git config user.name cnb
    git config user.email cnb@cnb.cool
    git add profile-metrics
    git diff --quiet --cached || git commit -m "chore: update profile-metrics"
    git push
```

产物落在 `output_dir`（默认 `profile-metrics/`）；单主题（默认，只配 `theme`）与双版（`themes: light, dark`）分别长这样：

```
profile-metrics/                              # 单主题
├── general.svg        每张卡片一个 SVG
├── repos.svg
├── social.svg
├── habits.svg
├── placeholder.svg    行间占位图（清浮动用）
└── embed.md           可直接粘进 README 的拼图片段

profile-metrics/                              # themes: light, dark
├── general-light.svg  / general-dark.svg
├── repos-light.svg    / repos-dark.svg
├── social-light.svg   / social-dark.svg
├── habits-light.svg   / habits-dark.svg
├── placeholder.svg
└── embed.md            <picture> 拼图（深色源由 raw_base 拼出）
```

把 `embed.md` 的内容整段粘进 README 就是两列拼图。单主题是 `<img>`：

```html
[<img align="left" width="480" src="profile-metrics/general.svg">](#)
[<img align="right" width="480" src="profile-metrics/repos.svg">](#)

[<img width="100%" height="1" src="profile-metrics/placeholder.svg">](#)

[<img align="left" width="480" src="profile-metrics/social.svg">](#)
[<img align="right" width="480" src="profile-metrics/habits.svg">](#)
```

双版用 `<picture>`，深色系统下自动换 `-dark.svg`（同一张卡浅/深几何完全相同，切换不跳动）：

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://cnb.cool/<owner>/<repo>/-/git/raw/main/profile-metrics/general-dark.svg">
  <img align="left" width="480" src="profile-metrics/general-light.svg">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://cnb.cool/<owner>/<repo>/-/git/raw/main/profile-metrics/repos-dark.svg">
  <img align="right" width="480" src="profile-metrics/repos-light.svg">
</picture>

[<img width="100%" height="1" src="profile-metrics/placeholder.svg">](#)
...
```

约定与可调项：

- **卡片名即文件名**，也是卡片级参数的前缀；只允许字母数字与 `. _ -`，含路径分隔符会直接报错。
- **等高对齐**：默认把同批卡片补到与最高的一张齐平（`align_height: false` 可关），
  否则并排的两张会一高一低。
- **页脚只印在最后一张**：每张都带时间戳，拼在一起会重复 N 遍。
- **`<source srcset>` 只能写绝对地址**：深色源自动按 `CNB_API_ENDPOINT` / `CNB_REPO_SLUG` / `CNB_BRANCH` /
  `output_dir` 推算成 `https://<host>/<slug>/-/git/raw/<branch>/<output_dir>/<卡片>-dark.svg`；
  GitHub 侧按 `GITHUB_REPOSITORY` / `GITHUB_REF` 推算成
  `https://raw.githubusercontent.com/<slug>/<branch>/<output_dir>/<卡片>-dark.svg`
  （PR 的 `refs/pull/*` 不是稳定分支，推不出地址，只输出浅色 `<img>`）；
  产物最终放到别的目录（如 `assets/`）或推算失败时，用 `raw_base` 显式指定成品目录的 raw 前缀
  （如 `https://cnb.cool/<owner>/<repo>/-/git/raw/main/assets/`）。拿不到前缀时只输出浅色 `<img>` 并告警，不会瞎拼地址。
- **取数按「插件 + 参数」去重**：同一插件被多张卡用到时只请求一次。
  注意不同插件常常共用一个接口（`calendar` / `contributions` / `habits` / `score` / `streaks`
  都是 `/users/{u}/calendar`），把它们拆到不同卡片会各拉一遍 ——
  运行时会打印各接口的调用次数，重复时会提示合并。

## 参数

`settings` 中的 key 会转为大写并加 `PLUGIN_` 前缀注入容器（CNB 插件规范）。

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `platform` | string | 自动推断 | 数据源：`cnb` / `github`；有 CNB 内置变量时取 `cnb`，在 Actions 里取 `github` |
| `username` | string | CNB：`CNB_BUILD_USER` → `CNB_REPO_SLUG` owner；GitHub：`GITHUB_REPOSITORY` owner | 目标用户名 |
| `token` | string | CNB：`CNB_TOKEN`；GitHub：`GITHUB_TOKEN` | 访问令牌；GitHub 侧建议自备 classic PAT |
| `endpoint` | string | CNB：`CNB_API_ENDPOINT`；GitHub：`GITHUB_API_URL` | REST 服务地址（GitHub Enterprise 形如 `https://<host>/api/v3`） |
| `graphql_endpoint` | string | `https://api.github.com/graphql` | GitHub GraphQL 地址（企业版用 `GITHUB_GRAPHQL_URL`） |
| `template` | string | `classic` | 模板名，`classic` / `terminal` |
| `plugins` | 数组 | `base` | 单卡片模式的插件列表，逗号分隔 |
| `cards` | 数组 | — | 多卡片模式的卡片名列表，顺序即拼图顺序 |
| `card_<名>_plugins` | 数组 | — | 该卡片的插件列表 |
| `output` | string | `profile-metrics.svg` | 单卡片模式的输出文件（相对工作区） |
| `output_dir` | string | `profile-metrics` | 多卡片模式的输出目录 |
| `align_height` | bool | `true` | 同批卡片统一高度（取最大值，短的补白） |
| `theme` | string | `light` | `light` / `dark`；不写 `themes` 时只出这一版 |
| `themes` | 数组 | `[theme]` | 要产出的主题列表（`light,dark`）：多于一项时每张卡各出一版，文件名加 `-<主题>` 后缀，`embed.md` 用 `<picture>` 自动切深色 |
| `preset` | string | `github` | 主题预设：`github` / `tokyonight` / `gruvbox` / `radical` / `transparent`（`transparent` 不铺底色、不画色带） |
| `accent` | string | 沿用预设 | 自定义主色 `#rgb` / `#rrggbb`，同时覆盖强调色、主色上的文字色与热力图色阶 |
| `raw_base` | string | 自动推算 | 成品卡片目录的对外 raw 地址前缀（如 `https://cnb.cool/<owner>/<repo>/-/git/raw/main/assets/`），用于拼 `<picture>` 的绝对深色地址 |
| `width` | number | `480` | 输出画布宽度（与上游一致）；内容按 390 设计宽排布后整体等比缩放 |
| `padding` | number | `16` | 画布内边距（0–64） |
| `gap` | number | `12` | 区块间距（0–48） |
| `mock` | bool | `false` | 用假数据渲染，便于本地无令牌调试 |
| `timeout` | number | `15000` | API 超时（毫秒） |

全局参数与插件参数的错误处理不同：插件参数写错会**报错**（并列出该插件支持的全部参数），
布局参数 `padding` / `gap` 超出范围则**夹到边界** ——
后者是锦上添花的微调，为此中断整张卡片不值得。

布尔值接受 `true`/`on`/`yes`/`1`，数组以英文逗号分隔。

### 插件参数

每个插件用 `inputs` 自描述参数，按 `PLUGIN_<插件名>_<参数名>` 读取：

```yaml
settings:
  plugins: base, calendar, stacks
  base_inline_avatar: false      # -> PLUGIN_BASE_INLINE_AVATAR
  calendar_limit: 26             # -> PLUGIN_CALENDAR_LIMIT
  calendar_metric: score         # -> PLUGIN_CALENDAR_METRIC
  pinned_limit: 0                # -> PLUGIN_PINNED_LIMIT
  stacks_limit: 6                # -> PLUGIN_STACKS_LIMIT
```

多卡片模式下可用 `card_<卡片名>_<插件>_<参数>` 覆盖，只对该卡片生效：

```yaml
settings:
  cards: general, overview
  card_general_plugins: calendar
  card_overview_plugins: calendar
  calendar_limit: 26               # 两张卡都是 26
  card_general_calendar_limit: 52  # general 卡例外
```

参数做类型校验与枚举 / 范围校验。取值非法时**报错并列出该插件支持的全部参数**；
出现未声明的参数（拼写错误）**打印警告并忽略**，不会静默生效：

```
[profile-metrics] 插件 calendar 失败: calendar.metric 取值无效: "bogus"（可选: commits, pr, issues, score, all）
[profile-metrics] calendar 参数: PLUGIN_CALENDAR_LIMIT (number, 默认: 0); PLUGIN_CALENDAR_METRIC (string, 默认: "commits")
```

## 输出变量

插件通过 `##[set-output key=value]` 输出，配合 `exports` 导出为环境变量供后续 Job 使用：

| 变量 | 说明 |
| --- | --- |
| `svg_path` | 第一张卡片的路径（单卡片模式下同 `output`） |
| `svg_paths` | 全部卡片路径，逗号分隔 |
| `svg_path_<卡片名>` | 每张卡片的路径 |
| `svg_path_<卡片名>_<主题>` | 多主题模式下每张卡每版的路径（如 `svg_path_general_light`），取代不带主题后缀的写法 |
| `svg_width` | 画布宽度 |
| `svg_height` | 画布高度（按插件声明高度累加得出；等高对齐时为公共高度） |

```yaml
- name: profile-metrics
  image: docker.cnb.cool/<group>/profile-metrics:latest
  settings:
    username: h1s97x
  exports:
    svg_path: SVG_PATH
    svg_height: SVG_HEIGHT
- name: report
  script: echo "生成 $SVG_PATH，高度 $SVG_HEIGHT"
```

## 插件

| 插件 | 说明 | 文档 |
| --- | --- | --- |
| `base` | 头像 / 昵称 / bio / 关注数 / 仓库数 / Star 数 | [→](./src/plugins/base/README.md) |
| `achievements` | 成就徽章墙（由已有计数推算阈值，无新接口） | [→](./src/plugins/achievements/README.md) |
| `activity` | 活跃概览 + 最近动过的仓库 | [→](./src/plugins/activity/README.md) |
| `calendar` | 活跃度热力图 | [→](./src/plugins/calendar/README.md) |
| `contributions` | 提交 / PR / Code Review / Issue 四类贡献计数 | [→](./src/plugins/contributions/README.md) |
| `groups` | 参与的团队（列表端点未实测，退化为计数） | [→](./src/plugins/groups/README.md) |
| `habits` | 活跃分的星期分布 | [→](./src/plugins/habits/README.md) |
| `people` | 粉丝 / 关注 / 互关名单 | [→](./src/plugins/people/README.md) |
| `pinned` | 置顶仓库 | [→](./src/plugins/pinned/README.md) |
| `repositories` | 最近更新的仓库列表 | [→](./src/plugins/repositories/README.md) |
| `score` | 活跃分的月度柱状图 | [→](./src/plugins/score/README.md) |
| `stacks` | 技术栈分布（按仓库数，非代码字节） | [→](./src/plugins/stacks/README.md) |
| `stars` | Star 过的仓库 | [→](./src/plugins/stars/README.md) |
| `steam` | Steam 玩家资料与游戏时长（第三方数据源） | [→](./src/plugins/steam/README.md) |
| `streaks` | 连续活跃天数 | [→](./src/plugins/streaks/README.md) |

各插件的参数、统计口径、接口实测行为与示例见对应文档。
插件参数表由 `npm run docs` 从插件 `inputs` 生成，始终与代码一致。

插件体系与接口约定见 [插件总览](./src/plugins/README.md)。

## 平台差异

两个平台共用同一套插件、模板与参数，差异只在**数据源能提供什么**。
GitHub 适配器（`src/github.ts`）把 GraphQL / REST 归一成与 CNB 相同的 `Api` 契约，
并用 `capabilities` 声明能力，插件据此降级 —— 不做平台名硬编码。

| 插件 | CNB | GitHub |
| --- | --- | --- |
| `calendar` | 每天带 commits / pr / issues / score / all | 只有每日总贡献数：`pr` / `issues` / `score` 自动降级为 `all` 并告警 |
| `score` / `habits` | 按平台活跃分累计 | 按每日贡献数累计，标题与单位随之改为 Contributions / contributions |
| `contributions` | 按天累加四类计数 | 改用 `contributionsCollection` 的区间总计；`score` 无口径，选中会告警并忽略 |
| `groups` | `/users/{u}/groups`（未实测，退化为计数） | `/users/{u}/orgs`，标题与单位改为 Organizations |
| `base` | 团队计数标为 groups | 同一项标为 organizations |
| `stacks` | 按仓库数统计（接口无语言字节数） | 同左；REST 只给语言名，颜色查本地 linguist 色表 |
| `activity` | date 维度的活跃详情 | 计数取区间总计，`private_score` 恒为 0（无此口径） |
| `achievements` / `streaks` | 由日历与计数推算 | 口径不变：活跃天数与连续天数照算，成就计数取区间总计 |

口径说明：

- GitHub 的日历每天只有「总贡献数」，适配器把它写进 `commit_count`，分类数据另由
  `contributions()` 提供区间总计；没有的字段（活跃分、次语言、verified、私有活跃分）**一律不编造**。
- 置顶仓库在 GitHub 没有 REST 端点，只能走 GraphQL `pinnedItems`（上游同样如此）。
- `contributionsCollection` 的区间上限是一年，适配器按 ≤366 天切片后合并。

## 架构

一句话：**插件并发取数 → 按声明顺序渲染 → 累加各插件声明的高度 → 写出 SVG**。
不做浏览器实测，高度由插件自行声明（高度契约），因此镜像体积小、渲染在毫秒级完成。

设计细节与约定原因见 **[ARCHITECTURE.md](./ARCHITECTURE.md)**：

- [目录结构](./ARCHITECTURE.md#目录结构)
- [数据流](./ARCHITECTURE.md#数据流)
- [高度契约（为什么不引入 Puppeteer）](./ARCHITECTURE.md#高度契约为什么不引入-puppeteer)
- [参数系统](./ARCHITECTURE.md#参数系统)
- [执行模型](./ARCHITECTURE.md#执行模型)
- [模板与插件解耦](./ARCHITECTURE.md#模板与插件解耦)

模板相关见 [模板总览](./src/templates/README.md)。

两个模板对同一份数据渲染出**完全相同的高度**（高度由插件声明，模板改不了），
但呈现完全不同 —— 详见[模板总览](./src/templates/README.md#高度由插件决定模板改不了)。

## 开发插件

在 `src/plugins/` 下建模块，导出：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `name` | ✅ | 插件名，决定参数前缀与 partial 文件名 |
| `height(data)` | ✅ | 声明渲染高度（px） |
| `prepare(ctx)` | ✅ | 拉取并整理数据，返回传给模板的对象 |
| `inputs` | | 参数自描述 |

`prepare` 的上下文：

| 字段 | 说明 |
| --- | --- |
| `api` | CNB Open API 客户端（`mock: true` 时为假数据源） |
| `config` | 全局参数（username / token / width / timeout 等） |
| `utils` | `formatNumber` / `formatPercent` / `formatDate` / `toDataUri` / `compact` |
| `options` | 本插件参数（已按 `inputs` 解析并校验） |

以尚未实现的 `repositories` 插件为例（`src/plugins/repositories/index.ts`）：

```ts
const ROW_HEIGHT = 20

export default {
  name: "repositories",

  inputs: {
    limit: { type: "number", default: 5, min: 1, max: 20, description: "展示仓库数" },
  },

  height: data => 24 + data.repos.length * ROW_HEIGHT,

  async prepare({ api, config, options }) {
    const repos = await api.repos(config.username, { limit: options.limit })
    return {
      repos: repos.map(repo => ({
        name: repo.name,
        description: repo.description,
        language: repo.language,
        stars: repo.star_count,
      })),
    }
  },
}
```

再建 `src/templates/classic/partials/repositories.ejs`（纯 SVG 片段，根节点 `data-height` 声明高度）：

```ejs
<g class="plugin-repositories" data-height="<%= height %>">
  <%- h.head({ icon: "package", title: "Repositories", metric: `${data.repos.length} repos`, right: innerWidth - 8 }) %>
  <% data.repos.forEach((repo, i) => { %>
    <%- h.text(h.fitText(repo.name, 120, 11), { x: 8, y: h.rowBaseline(i, 11), size: 11, tone: "fg" }) %>
    <%- h.text(repo.language || "", { x: innerWidth - 8, y: h.rowBaseline(i, 10), size: 10, tone: "muted", anchor: "end" }) %>
  <% }) %>
</g>
```

最后在 `src/plugins/index.ts` 注册：

```ts
import repositories from "./repositories/index.ts"

export const registry = { base, calendar, repositories }
```

模板中可用变量：`data`（`prepare` 的返回值）、`height`（`height(data)` 的结果）、`plugin`（插件模块本身）、
`innerWidth`（画布可用宽度，默认 358）、`h`（`src/svg.ts` 的 SVG 基元，含 `escapeXml`）。

**高度相关的两个注意事项**：

1. partial 必须显式声明高度且与 `height(data)` 一致：classic 根元素写 `data-height="<%= height %>"`
   （`<g class="plugin-…" data-height="N">`），terminal 写 `style="height:<%= height %>px"`。
2. 宽度也要自行把控 —— 画布可用宽度为 `innerWidth`（`width - 32`，画布左右内边距各 16）。
   超出不会被裁切，但会盖到相邻内容；长文本用 `h.fitText(text, maxWidth, size)` 截断。

## 本地开发

```bash
npm install

# 无令牌调试（mock 数据）
PLUGIN_USERNAME=h1s97x PLUGIN_MOCK=true PLUGIN_OUTPUT=./profile-metrics.svg node src/index.ts

# 指定插件与参数
PLUGIN_USERNAME=h1s97x PLUGIN_MOCK=true \
  PLUGIN_PLUGINS=base,calendar PLUGIN_CALENDAR_LIMIT=26 \
  PLUGIN_OUTPUT=./profile-metrics.svg node src/index.ts

# 真实数据（需要访问令牌）
CNB_TOKEN=<your-token> PLUGIN_USERNAME=h1s97x node src/index.ts

# GitHub 数据源（GraphQL 必须带令牌，建议 classic PAT）
PLUGIN_PLATFORM=github PLUGIN_USERNAME=octo PLUGIN_TOKEN=<pat> node src/index.ts

# 镜像测试
docker build -t profile-metrics .
docker run --rm -e PLUGIN_USERNAME=h1s97x -e PLUGIN_MOCK=true \
  -v $(pwd):/workspace -w /workspace profile-metrics
```

新增 mock 数据源时注意与真实接口保持一致，否则本地调试通过、线上却出错。
例如日历接口的 key 是 `YYYYMMDD` 且只返回有活动的日期，`src/mock.ts` 也遵循了这一点。

## 测试

```bash
npm test
```

用 Node 内置 test runner（`node:test`），无额外依赖，也不需要令牌：

- 单元测试覆盖参数解析、工具函数、渲染器与各插件的取数逻辑
- 端到端用例以子进程跑 `src/index.ts`（mock 数据），校验产物、输出变量与失败隔离
- 其中「高度契约」用例会比对插件声明高度与 partial 实际写死的高度，
  这是本项目最容易改坏、也最难在本地肉眼发现的地方

新增插件后请补对应的用例，约定见 [CONTRIBUTING.md](./CONTRIBUTING.md#测试)。

## 故障排查

**匿名调用返回 401**

```
[profile-metrics] 未检测到 CNB_TOKEN，调用 Open API 将返回 401
```

CNB Open API 必须鉴权。流水线内会自动使用内置 `CNB_TOKEN`；
本地调试需自行传入访问令牌，或加 `PLUGIN_MOCK=true`。

**个人令牌报 403**

```
{"errcode":10023,"errmsg":"... Missing required scopes: account-engage:r"}
```

个人令牌**默认没有任何账号权限**，需手动勾选两项只读 scope：

| scope | 用于 |
| --- | --- |
| `account-profile:r` | `base`、`people` |
| `account-engage:r` | `calendar`、`contributions`、`people`、`stacks` |

入口：`个人设置` → [访问令牌](https://cnb.cool/profile/token)。
详见 [CONTRIBUTING.md](./CONTRIBUTING.md#令牌需要什么权限)。

**GitHub 侧贡献数据全是 0**

内置 `GITHUB_TOKEN` 只能读当前仓库，拿它查 `contributionsCollection` 会得到 0 贡献 ——
请自备令牌填进 `token`。上游要求 classic PAT（`public_repo`、`read:user`，读组织再加 `read:org`）；
细粒度令牌在本项目里未实测。

**插件失败但卡片仍生成**

这是预期行为：失败插件被隔离，其余插件正常渲染，原因显示在卡片顶部。
完整信息与可用参数见构建日志。

**卡片底部有空白 / 内容被裁切**

插件声明的高度与 partial 实际高度不符。检查 `height(data)` 的计算是否覆盖了
所有行高、间距与内边距，以及 partial 是否显式写死了高度。

**公开仓库的卡片缺少私有贡献**

公开仓库的流水线令牌只能访问公开数据，这是平台的安全限制。

**定时任务没有触发**

- 配置 key 必须是 `"crontab: <cron>"`，且只能放在明确的单一分支下（不支持 glob）。
- cron 最小间隔 5 分钟。
- 若负责人被移出仓库，任务会执行失败，需由有权限的用户修改配置重新推送。

## 已确认的接口差异

实现插件前值得知道的 CNB Open API 特性（均为实测结论）：

- CNB 仓库接口**不提供语言字节数**，也没有 Linguist 类接口，
  因此做不出 GitHub 那种"代码字节占比"。这是 `stacks` 插件按仓库数统计、
  且不叫 `languages` 的原因。
- swagger 中定义的仓库 `language` 字段**在实际返回中不存在**，
  语言信息在 `languages` / `second_languages` 对象里（`{ language, color }`），
  且可能为空字符串，需过滤。
- 日历接口**只返回有活动的日期**，且未填充完整一年，历史年份可能返回空对象。
  缺失日期需自行补零，否则热力图全是洞。
- 日历的"有活动"指任意字段非 0，与 `commit_count > 0` 不等价
  （存在 `{"score":5,"commit_count":0}` 这类数据）。
- `/users/{username}` 的 `avatar` **可能是空字符串**（并非所有账号都设了头像），
  此时 `toDataUri` 走占位图分支。
- `/followers` 与 `/following` 只返回 `nickname`、`username`、`is_following`、`freeze`
  四个字段，**不含 `avatar`**。做不出头像墙，
  除非对每个用户再单独请求一次（N+1）。
- `/pinned-repos`、`/stared-repos` 与 `/repos` **同构**，
  额外带 `pinned` / `pinned_time` / `stared` / `star_time` / `access`。
  未置顶或未 star 时，时间字段是 `0001-01-01T00:00:00Z` 而非 `null`。
- `/activities` 的 `commits[]` 里 `detail` **只有 `path`**（不是完整 commit 对象），
  `time` 是数字而非时间戳；
  `repos[].detail` 比 `/repos` 返回的仓库对象少 `web_url` 与 `access`。

GitHub 侧（`src/github.ts`；实现依据上游 lowlighter/metrics 的取数方式与官方文档，**尚未用真实令牌做线上实测**）：

- 置顶仓库**没有 REST 端点**，只能走 GraphQL `pinnedItems`（上游同样如此）。
- `contributionsCollection` 的区间上限是一年，超出会被服务端拒绝，因此按 ≤366 天切片再合并。
- `/users/{u}/repos` 只给语言名，颜色查本地 linguist 色表（`src/github-colors.ts`）；
  表里没有的语言留空，由插件用灰兜底。
- `/users/{u}/starred` 默认不带 `starred_at`，要 `Accept: application/vnd.github.star+json`。
- REST 只支持 `created` / `updated` / `pushed` 排序，没有按 star 数排序。
- 没有 CNB 的活跃分、次语言、verified、私有活跃分口径 —— 一律不编造。

上述结论已固化为断言，见 `tests/mock.test.ts`。改 mock 前请先重新核对接口。

## 许可

[MIT](./LICENSE) © 2026 h1s97x

## 参考

- [lowlighter/metrics](https://github.com/lowlighter/metrics) —— 本项目的思路来源
- [GitHub GraphQL API](https://docs.github.com/en/graphql)
- [GitHub REST API](https://docs.github.com/en/rest)
- [GitHub 复合动作（composite action）](https://docs.github.com/en/actions/creating-actions/creating-a-composite-action)
- [CNB Open API](https://api.cnb.cool)
- [CNB 插件制作](https://docs.cnb.cool/zh/build/create-plugin.md)
- [CNB 定时任务](https://docs.cnb.cool/zh/build/crontab.md)