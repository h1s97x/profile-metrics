# 11 · 运行与部署

## 环境要求

- Node.js **≥ 22.18**（依赖原生 TypeScript 类型剥离；运行期还用到原生 `fetch` 与 `AbortSignal.timeout`）
- 无需构建步骤：`node src/index.ts` 直接运行

```bash
git clone <repo>
cd profile-metrics
npm install
```

---

## 本地运行

参数通过 `PLUGIN_*` 环境变量注入（模拟流水线行为）。

```bash
# 无令牌调试（mock 数据）
PLUGIN_USERNAME=h1s97x PLUGIN_MOCK=true PLUGIN_OUTPUT=./profile-metrics.svg node src/index.ts

# 指定插件与参数
PLUGIN_USERNAME=h1s97x PLUGIN_MOCK=true \
  PLUGIN_PLUGINS=base,calendar PLUGIN_CALENDAR_LIMIT=26 \
  PLUGIN_OUTPUT=./profile-metrics.svg node src/index.ts

# 真实数据（需要访问令牌）
CNB_TOKEN=<your-token> PLUGIN_USERNAME=h1s97x node src/index.ts

# 指定模板与主题
PLUGIN_USERNAME=h1s97x PLUGIN_MOCK=true PLUGIN_TEMPLATE=terminal PLUGIN_THEME=dark node src/index.ts

# 多卡片：一次产出多张 SVG + 拼图片段
PLUGIN_USERNAME=h1s97x PLUGIN_MOCK=true PLUGIN_THEME=dark \
  PLUGIN_CARDS=general,repos \
  PLUGIN_CARD_GENERAL_PLUGINS=base,calendar \
  PLUGIN_CARD_REPOS_PLUGINS=repositories,stacks \
  PLUGIN_OUTPUT_DIR=./profile-metrics node src/index.ts
```

产物合法性可顺带验证：

```bash
python3 -c "import xml.dom.minidom as m; m.parse('profile-metrics.svg')"
```

## Docker 运行

```bash
docker build -t profile-metrics .
docker run --rm -e PLUGIN_USERNAME=h1s97x -e PLUGIN_MOCK=true \
  -v $(pwd):/workspace -w /workspace profile-metrics
```

镜像要点：

```dockerfile
1:16:Dockerfile
# Node ≥ 22.18 原生支持 TypeScript 类型剥离，无需构建步骤即可直接运行 .ts
FROM node:22-alpine
...
# 使用绝对路径，避免 CNB 插件系统覆盖工作目录后找不到模块
ENTRYPOINT ["node", "/app/src/index.ts"]
```

- `FROM node:22-alpine` + `apk add ca-certificates`（调用 `https://api.cnb.cool` 需要 CA 证书）
- `npm ci --omit=dev` 保证按 lock 精确安装、构建可复现
- 只 `COPY src`（不拷 tests / scripts）
- `ENTRYPOINT` 用**绝对路径**，避免 CNB 插件系统覆盖工作目录后找不到模块

---

## 作为 CNB 流水线插件使用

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
            theme: dark
            cards: general, repos, social
            card_general_plugins: base, calendar, stacks
            card_repos_plugins: repositories, pinned
            card_social_plugins: people, stars, achievements
            calendar_limit: 26
            calendar_metric: score
            stacks_limit: 6
        - name: commit and push
          script: |
            git config user.name cnb
            git config user.email cnb@cnb.cool
            git add profile-metrics
            git diff --quiet --cached || git commit -m "chore: update profile-metrics"
            git push
```

要点：

- 定时任务的配置 key 为 `"crontab: <POSIX cron>"`，时区 `Asia/Shanghai`，最小间隔 5 分钟
- 执行身份是**最后修改该 crontab 配置并推送**的用户
- 插件容器默认把工作区映射为工作目录，`output` / `output_dir` 写相对路径即可落在仓库里
- **无需配置令牌**：流水线内置的 `CNB_TOKEN` 自动生效
- 不配 `cards` 就是单卡片模式（`plugins` + `output`），产物与旧版一致

多卡片模式的产物在 `output_dir`（默认 `profile-metrics/`）：每张卡一个 SVG，外加
`placeholder.svg`（行间占位图）与 `embed.md`（拼图片段）。把 `embed.md` 整段粘进 README：

```html
[<img align="left" width="480" src="profile-metrics/general.svg">](#)
[<img align="right" width="480" src="profile-metrics/repos.svg">](#)

[<img width="100%" height="1" src="profile-metrics/placeholder.svg">](#)

[<img align="left" width="480" src="profile-metrics/social.svg">](#)
```

配置了 `themes: light, dark` 时每张卡产出 `-light.svg` / `-dark.svg` 两份，
`embed.md` 改为 `<picture>`，`<source media="(prefers-color-scheme: dark)">` 的 `srcset` 需要用
`raw_base` 拼绝对地址（不配时按仓库与 `output_dir` 自动推算；推算不出则只保留浅色 `<img>` 并告警）：

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://cnb.cool/<owner>/<repo>/-/git/raw/main/profile-metrics/general-dark.svg">
  <img align="left" width="480" src="profile-metrics/general-light.svg">
</picture>
```

单卡片模式则直接引用：

```markdown
![profile-metrics](./profile-metrics.svg)
```

## 作为 GitHub Action 使用

仓库根目录的 [`action.yml`](../action.yml) 是一个 **composite action**：单个 bash 步骤（`action/run.sh`）
把输入项翻译成 `PLUGIN_*` 环境变量，拉镜像跑容器，再把容器吐出的 `##[set-output]` 写进 `$GITHUB_OUTPUT`。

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
          token: ${{ secrets.METRICS_TOKEN }}
          user: h1s97x
          plugin_base: yes
          plugin_calendar: yes
          plugin_calendar_limit: 26
          plugin_repositories: yes
          plugin_stacks: yes
          output_action: commit
```

要点：

- `action.yml` **由 `scripts/docs.ts` 生成**（`npm run docs`），与插件参数表同源；改了插件 `inputs` 必须重新生成
- 输入项命名对齐上游 [lowlighter/metrics](https://github.com/lowlighter/metrics)：`token`（必填）、`user`、`filename`、
  `template`、`output_action`、`committer_token` / `committer_branch` / `committer_message`、`use_mocked_data`、
  `use_prebuilt_image`、`config_order`、`plugin_<名字>` 与 `plugin_<名字>_<参数>`
- 本项目额外提供：`platform`（Action 里默认 `github`）、`output_dir`、`theme` / `themes`、`preset`、`accent`、
  `width`、`raw_base`、`config`（多行 `KEY=VALUE` 兜底，用于 `cards` / `card_<名>_plugins` 这类参数表覆盖不到的项）
- **composite action 的 step 不会自动注入 `INPUT_*` 环境变量**（与 JS / Docker action 不同）：
  `action.yml` 为每个输入项显式声明 `INPUT_<大写名>: ${{ inputs.<名> }}`，`run.sh` 的 `input()` 才读得到值；
  漏声明一项，那项输入会静默变成空值（表现为「未检测到 GITHUB_TOKEN」+ 退回单卡片默认插件）
- 镜像默认 `ghcr.io/h1s97x/profile-metrics:latest`；`use_prebuilt_image: false` 改为本地 `docker build`
- **`inputs` 段（`default` 与 `description` 都算）不能写 `${{ }}` 表达式**：Actions 加载 `action.yml` 时只认
  `inputs` 上下文，写 `github.token` 会报 `Unrecognized named-value: 'github'`，整个 Action 直接加载失败。
  需要 workflow 上下文的缺省值一律在 step 的 `env` 里注入（`committer_token` 就是这么兜底的）
- 与上游的两处差异：容器用 `-e NAME` 逐个传变量（上游用 `--env-file .env`）；本 Action **不声明 `outputs:`**，
  容器里的 `##[set-output]` 由 `run.sh` 翻译进 `$GITHUB_OUTPUT`
- 上游有、本项目**不支持**的输入项：`repo`、`markdown*`、`output_action: pull-request | gist`、`committer_gist`、
  `optimize`、`setup_community_templates`、`query`、`extras_css` / `extras_js`、`github_api_*`、`retries*`、
  `clean_workflows`、`delay`、`quota_required_*`、`notice_releases`、`plugins_errors_fatal`、`debug*`、`verify`、
  `dryrun`、`experimental_features`、`config_*`（`config_order` 除外）
- `output_action: commit` 会把产物提交回当前分支（默认 `profile-metrics.svg` 与 `output_dir`），需要 `contents: write`；
  `output_action: none` 只生成不提交
- 令牌见下方「令牌与权限」

## 参数速查

`settings` 中的 key 会转为大写并加 `PLUGIN_` 前缀注入容器。

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `username` | string | `CNB_BUILD_USER` → `CNB_REPO_SLUG` owner | 目标用户名 |
| `token` | string | `CNB_TOKEN` | 访问令牌 |
| `template` | string | `classic` | `classic` / `terminal` |
| `plugins` | 数组 | `base` | 插件列表，逗号分隔（单卡片模式） |
| `cards` | 数组 | — | 多卡片模式的卡片名列表，顺序即拼图顺序 |
| `card_<名>_plugins` | 数组 | — | 该卡片的插件列表 |
| `output` | string | `profile-metrics.svg` | 输出文件（相对工作区，单卡片模式） |
| `output_dir` | string | `profile-metrics` | 多卡片模式的输出目录 |
| `align_height` | bool | `true` | 同批卡片统一高度（取最大值，短的补白） |
| `theme` | string | `light` | `light` / `dark`（不写 `themes` 时只出这一版） |
| `themes` | 数组 | `[theme]` | 要产出的主题列表（`light,dark`），多于一项时文件名加 `-<主题>` 后缀、embed 用 `<picture>` |
| `preset` | string | `github` | `github` / `tokyonight` / `gruvbox` / `radical` / `transparent` |
| `accent` | string | 沿用预设 | 自定义主色 `#rgb` / `#rrggbb` |
| `raw_base` | string | 自动推算 | 成品目录的对外 raw 地址前缀，用于 `<picture>` 的深色绝对地址 |
| `width` | number | `480` | 输出画布宽度（与上游一致；内容按 390 设计宽排布后整体等比缩放） |
| `padding` | number | `16` | 画布内边距（0–64，越界夹取） |
| `gap` | number | `12` | 区块间距（0–48，越界夹取） |
| `mock` | bool | `false` | 用假数据渲染，便于本地无令牌调试 |
| `timeout` | number | `15000` | API 超时（毫秒） |

插件参数见 [07 · 插件体系](./07-plugin-system.md)。布尔值接受 `true` / `on` / `yes` / `1`，
数组以英文逗号分隔。

## 输出变量

插件通过 `##[set-output key=value]` 输出，配合 `exports` 导出为环境变量供后续 Job 使用：

| 变量 | 说明 |
| --- | --- |
| `svg_path` | 第一张卡片的路径（单卡片模式下同 `output`） |
| `svg_paths` | 全部卡片路径，逗号分隔 |
| `svg_path_<卡片名>` | 每张卡片的路径 |
| `svg_path_<卡片名>_<主题>` | 多主题模式下每张卡每版的路径（如 `svg_path_general_light`） |
| `svg_width` | 画布宽度 |
| `svg_height` | 画布高度（等高对齐时为公共高度） |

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

## 令牌与权限

个人令牌**默认没有任何账号权限**，需手动勾选两项只读 scope：

| scope | 覆盖接口 | 用于 |
| --- | --- | --- |
| `account-profile:r` | `/users/{username}` | `base` |
| `account-engage:r` | `/calendar`、`/repos`、`/activities`、`/pinned-repos`、`/stared-repos`、`/followers`、`/following` | `calendar`、`stacks`、`pinned` |

入口：`个人设置` → [访问令牌](https://cnb.cool/profile/token)。**只要这两项，都是只读，不要勾任何 `:rw`。**

> 流水线里的 `CNB_TOKEN` 无需配置 —— 可信事件（含 `crontab`）的内置令牌默认就带这两项。
> 建议给调试令牌设最短有效期，用完即删；**不要把令牌贴到 Issue、PR 或聊天记录里。**

### GitHub 侧

Action 里读数据用输入项 `token`（classic PAT），提交产物用 `committer_token`（留空时用 `${{ github.token }}`），两者分开。

| scope | 覆盖接口 | 用于 |
| --- | --- | --- |
| `public_repo` | `/users/{u}/repos`、`/users/{u}/starred` | `repositories`、`stacks`、`stars` |
| `read:user` | GraphQL `user(login:)`、`contributionsCollection`、`pinnedItems`、`/users/{u}/followers` | `base`、`calendar`、`contributions`、`pinned`、`people` |
| `read:org` | `organizations.totalCount` | `groups`（可选） |

> `GITHUB_TOKEN` 只能读公开数据，**贡献日历会是 0**；细粒度令牌（fine-grained）未在本项目实测，
> 上游 lowlighter/metrics 明确要求 classic PAT。

---

## 故障排查

### 匿名调用返回 401

```
[profile-metrics] 未检测到 CNB_TOKEN，调用 Open API 将返回 401
```

CNB Open API 必须鉴权。流水线内会自动使用内置 `CNB_TOKEN`；
本地调试需自行传入访问令牌，或加 `PLUGIN_MOCK=true`。

### 个人令牌报 403

```json
{"errcode":10023,"errmsg":"... Missing required scopes: account-engage:r"}
```

个人令牌默认无账号权限，需手动勾选 `account-profile:r` 与 `account-engage:r`。

### 插件失败但卡片仍生成

**这是预期行为**：失败插件被隔离，其余插件正常渲染，原因显示在卡片顶部（告警块）。
完整信息与可用参数见构建日志。

> 注意：失败不影响退出码，但 CI 的端到端用例会检查产物中是否出现告警块 ——
> 本地看到卡片顶部出现告警时，CI 同样会失败。

### 卡片底部有空白 / 内容被裁切

插件声明的高度与 partial 实际高度不符。检查 `height(data)` 的计算是否覆盖了
所有行高、间距与内边距，以及 partial 是否显式写死了高度。

### 公开仓库的卡片缺少私有贡献

公开仓库的流水线令牌只能访问公开数据，这是平台的安全限制。

### 定时任务没有触发

- 配置 key 必须是 `"crontab: <cron>"`，且只能放在明确的单一分支下（不支持 glob）
- cron 最小间隔 5 分钟
- 若负责人被移出仓库，任务会执行失败，需由有权限的用户修改配置重新推送

## 相关文档

- [参数系统](./04-configuration.md)
- [测试与 CI](./10-testing-and-ci.md)
- [项目总览](./01-overview.md)
