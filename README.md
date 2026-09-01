# metrics

生成 CNB 个人 Profile 数据卡片（SVG）的流水线插件，思路源自
[lowlighter/metrics](https://github.com/lowlighter/metrics)，针对 CNB Open API 重写。

```yaml
main:
  "crontab: 0 0 * * *":
    - stages:
        - name: metrics
          image: docker.cnb.cool/<group>/metrics:latest
          settings:
            username: h1s97x
            plugins: base, calendar, stacks
        ```

> **命名约定**：仓库 / 镜像 / 目录统一叫 `metrics`（在 CNB 内由 `<group>/metrics` 区分，无需前缀）。
> 需要与外部区分时（文档、issue、生成的图片内）写作 **metrics for CNB**，
> 提及上游时写全称 `lowlighter/metrics`。

## 目录

- [快速开始](#快速开始)
- [参数](#参数)
- [输出变量](#输出变量)
- [插件](#插件)
- [架构](#架构)
- [开发插件](#开发插件)
- [本地开发](#本地开发)
- [故障排查](#故障排查)

## 快速开始

在个人资料仓库（`<username>/<username>`）新增 `.cnb.yml`：

```yaml
main:
  "crontab: 0 0 * * *":
    - name: generate metrics
      stages:
        - name: metrics
          image: docker.cnb.cool/<group>/metrics:latest
          settings:
            username: h1s97x
            template: classic
            plugins: base, calendar, stacks
            calendar_limit: 26
            calendar_metric: score
            stacks_limit: 6
            theme: dark
            output: metrics.svg
        - name: commit and push
          script: |
            git config user.name cnb
            git config user.email cnb@cnb.cool
            git add metrics.svg
            git diff --quiet --cached || git commit -m "chore: update metrics"
            git push
```

然后在仓库 README 里引用：

```markdown
![metrics](./metrics.svg)
```

要点：

- 定时任务的配置 key 为 `"crontab: <POSIX cron>"`，时区 `Asia/Shanghai`，最小间隔 5 分钟。
- 执行身份是**最后修改该 crontab 配置并推送**的用户。
- 插件容器默认把工作区映射为工作目录，`output` 写相对路径即可落在仓库里。
- 无需配置令牌：流水线内置的 `CNB_TOKEN` 自动生效。

## 参数

`settings` 中的 key 会转为大写并加 `PLUGIN_` 前缀注入容器（CNB 插件规范）。

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `username` | string | `CNB_BUILD_USER` → `CNB_REPO_SLUG` owner | 目标用户名 |
| `token` | string | `CNB_TOKEN` | 访问令牌，流水线内置临时令牌即可 |
| `template` | string | `classic` | 模板名 |
| `plugins` | 数组 | `base` | 插件列表，逗号分隔 |
| `output` | string | `metrics.svg` | 输出文件（相对工作区） |
| `theme` | string | `light` | `light` / `dark` |
| `width` | number | `480` | 画布宽度 |
| `mock` | bool | `false` | 用假数据渲染，便于本地无令牌调试 |
| `timeout` | number | `15000` | API 超时（毫秒） |

布尔值接受 `true`/`on`/`yes`/`1`，数组以英文逗号分隔。

### 插件参数

每个插件用 `inputs` 自描述参数，按 `PLUGIN_<插件名>_<参数名>` 读取：

```yaml
settings:
  plugins: base, calendar, stacks
  base_inline_avatar: false      # -> PLUGIN_BASE_INLINE_AVATAR
  calendar_limit: 26             # -> PLUGIN_CALENDAR_LIMIT
  calendar_metric: score         # -> PLUGIN_CALENDAR_METRIC
  stacks_limit: 6                # -> PLUGIN_STACKS_LIMIT
```

参数做类型校验与枚举 / 范围校验。取值非法时**报错并列出该插件支持的全部参数**；
出现未声明的参数（拼写错误）**打印警告并忽略**，不会静默生效：

```
[metrics] 插件 calendar 失败: calendar.metric 取值无效: "bogus"（可选: commits, pr, issues, score, all）
[metrics] calendar 参数: PLUGIN_CALENDAR_LIMIT (number, 默认: 0); PLUGIN_CALENDAR_METRIC (string, 默认: "commits")
```

## 输出变量

插件通过 `##[set-output key=value]` 输出，配合 `exports` 导出为环境变量供后续 Job 使用：

| 变量 | 说明 |
| --- | --- |
| `svg_path` | 输出文件路径（同 `output`） |
| `svg_width` | 画布宽度 |
| `svg_height` | 画布高度（按插件声明高度累加得出） |

```yaml
- name: metrics
  image: docker.cnb.cool/<group>/metrics:latest
  settings:
    username: h1s97x
  exports:
    svg_path: SVG_PATH
    svg_height: SVG_HEIGHT
- name: report
  script: echo "生成 $SVG_PATH，高度 $SVG_HEIGHT"
```

## 插件

| 插件 | 数据源 | 参数 |
| --- | --- | --- |
| `base` | `GET /users/{username}`：头像 / 昵称 / bio / 关注数 / 仓库数 / Star 数 | `base_inline_avatar` |
| `calendar` | `GET /users/{username}/calendar`：活跃度热力图 | `calendar_limit`、`calendar_metric` |
| `stacks` | `GET /users/{username}/repos`：技术栈分布 | `stacks_limit`、`stacks_include_second` |

### base

`base_inline_avatar`（默认 `true`）控制头像是否转 base64 内联。
设为 `false` 时保留外链地址，体积更小，但依赖外链可访问。

### calendar

`calendar_limit` 为显示周数，`0` 表示按可用宽度自动填满。
格子边长在 `[5, 12]` 内自适应，调小周数可获得更大的格子：

| `calendar_limit` | 周数 | 格子边长 | 插件高度 | 单独使用时的卡片总高 |
| --- | --- | --- | --- | --- |
| `0`（默认） | 53 | 6px | 90 | 146 |
| `26` | 26 | 12px | 132 | 188 |
| `40` | 40 | 7px | 111 | 167 |

（卡片总高 = 插件高度 + 画布上下内边距 32 + 页脚 24。多个插件叠加时按
[高度契约](#高度契约为什么不引入-puppeteer) 累加，并额外计入区块间距。）

`calendar_metric` 可选：

| 取值 | 统计口径 |
| --- | --- |
| `commits`（默认） | `commit_count` |
| `pr` | `pr_count` |
| `issues` | `issues_count` |
| `score` | `score`（CNB 活跃分） |
| `all` | 上述各项之和 |

> CNB 的 `score` 是独立于 commit 的活跃分。实测 `{"score":5,"commit_count":0}` 这类数据很常见，
> 若想反映"当天是否在平台上活跃"，`score` 比 `commits` 更合适。

### stacks

展示技术栈分布。**为什么不叫 `languages`**：

上游 lowlighter/metrics 的 `languages` 插件统计的是**代码字节数占比**
（GitHub 按仓库语言字节统计）。而 CNB 只提供主/次语言的名称与颜色，没有字节数，
也没有 Linguist 类接口，无法复现该口径。本插件统计的是**仓库数分布**：

- 主语言计 `1`
- 次语言计 `0.5`（`stacks_include_second`，默认开启）

所以它回答的是"我主要在哪些技术栈上工作"，而非"我写了多少代码"。
为避免与上游口径混淆，命名为 `stacks`。

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `stacks_limit` | `8` | 展示条数，`0` 表示全部。超出的合并为 `Other` |
| `stacks_include_second` | `true` | 是否按半权重计入次语言 |

颜色取自 CNB 返回的官方语言色，无需维护色表。

> 该插件会拉取最多 300 个仓库（分页）。`/repos` 返回的是「用户可见仓库」，
> 数量会大于用户详情里的 `public_repo_count`，因此卡片上的仓库数是扫描到的可见仓库数。

## 架构

```
src/
├── index.js        主流程：并发拉取插件数据 → 按声明顺序渲染 → 写文件
├── config.js       全局参数解析（PLUGIN_* 环境变量）
├── inputs.js       插件参数解析（PLUGIN_<插件名>_<参数名>）
├── api.js          CNB Open API 客户端（含分页）
├── mock.js         无令牌调试用的假数据源
├── utils.js        数字缩写 / 图片内联 / 占位图
├── renderer.js     EJS 渲染 + 高度累加
├── plugins/        插件，每个导出 name / height / inputs / prepare
└── templates/
    └── classic/    模板：image.svg.ejs + style.css + partials/<插件名>.ejs
```

### 数据流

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

几个关键约定：

**插件并发拉取，按声明顺序渲染。** 插件间无数据依赖，`Promise.allSettled` 并发拉取
（总耗时为最大值而非累加和）；渲染仍按 `plugins` 的声明顺序进行，卡片顺序不因完成快慢而抖动。

**单个插件失败不影响整体。** 失败插件被隔离，其余插件正常渲染，
失败原因以告警块形式显示在卡片顶部，并打印到日志。

**插件不声明自己用哪个 partial。** 由模板按 `partials/<插件名>.ejs` 查找，
否则插件就得知道自己会被哪些模板渲染，新增模板时要回头改所有插件。

### 高度契约（为什么不引入 Puppeteer）

上游在 `image.svg` 中写死 `height="99999"`，再用 Puppeteer 读取 `#metrics-end` 的 Y 偏移回填真实高度。

本插件不做浏览器渲染，改为**高度契约**：每个插件导出 `height(data)`，其 partial 用
内联 `style="height:Npx"` 保证 HTML 实际高度与声明一致，累加即得精确总高。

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

代价是插件需自行维护高度。若声明高度与 partial 实际高度不符，会出现空白或裁切 ——
因此 partial 必须显式写死高度，不要用 `auto`。

### 与 lowlighter/metrics 的差异

| 维度 | lowlighter/metrics | metrics for CNB |
| --- | --- | --- |
| 数据源 | GitHub GraphQL / REST | CNB Open API |
| 渲染 | EJS + Puppeteer 实测高度 | 纯 EJS + 高度契约 |
| 参数声明 | `metadata.yml`（构建期生成 `action.yml`） | 插件内 `inputs`（JS 对象，零构建） |
| 分发 | GitHub Action | CNB 流水线插件（Docker 镜像） |

上游用 YAML 声明参数，是因为要在构建期生成静态 `action.yml` 并驱动 Web 表单。
本项目的参数直接由环境变量注入，没有静态声明文件的需求，因此用 JS 对象，省掉构建步骤。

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
| `utils` | `formatNumber` / `formatDate` / `toDataUri` / `compact` |
| `options` | 本插件参数（已按 `inputs` 解析并校验） |

以尚未实现的 `repositories` 插件为例（`src/plugins/repositories.js`）：

```js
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

再建 `src/templates/classic/partials/repositories.ejs`：

```ejs
<section class="plugin-repositories" style="height:<%= height %>px">
  <% for (const repo of data.repos) { %>
    <div class="repo-row" style="height:20px">
      <span class="repo-name"><%= repo.name %></span>
      <span class="repo-lang"><%= repo.language %></span>
    </div>
  <% } %>
</section>
```

最后在 `src/plugins/index.js` 注册：

```js
import repositories from "./repositories.js"

export const registry = { base, calendar, repositories }
```

模板中可用变量：`data`（`prepare` 的返回值）、`height`（`height(data)` 的结果）、`plugin`（插件模块本身）。

**高度相关的两个注意事项**：

1. partial 必须显式声明高度（`style="height:Npx"`），且 N 与 `height(data)` 一致。
2. 宽度也要自行把控 —— 画布可用宽度为 `width - 32`（画布左右内边距各 16）。
   超出不会被裁切，但会挤压布局。

## 本地开发

```bash
npm install

# 无令牌调试（mock 数据）
PLUGIN_USERNAME=h1s97x PLUGIN_MOCK=true PLUGIN_OUTPUT=./metrics.svg node src/index.js

# 指定插件与参数
PLUGIN_USERNAME=h1s97x PLUGIN_MOCK=true \
  PLUGIN_PLUGINS=base,calendar PLUGIN_CALENDAR_LIMIT=26 \
  PLUGIN_OUTPUT=./metrics.svg node src/index.js

# 真实数据（需要访问令牌）
CNB_TOKEN=<your-token> PLUGIN_USERNAME=h1s97x node src/index.js

# 镜像测试
docker build -t metrics .
docker run --rm -e PLUGIN_USERNAME=h1s97x -e PLUGIN_MOCK=true \
  -v $(pwd):/workspace -w /workspace metrics
```

新增 mock 数据源时注意与真实接口保持一致，否则本地调试通过、线上却出错。
例如日历接口的 key 是 `YYYYMMDD` 且只返回有活动的日期，`src/mock.js` 也遵循了这一点。

## 故障排查

**匿名调用返回 401**

```
[metrics] 未检测到 CNB_TOKEN，调用 Open API 将返回 401
```

CNB Open API 必须鉴权。流水线内会自动使用内置 `CNB_TOKEN`；
本地调试需自行传入访问令牌，或加 `PLUGIN_MOCK=true`。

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

## 许可

[MIT](./LICENSE) © 2026 h1s97x

本项目借鉴了 [lowlighter/metrics](https://github.com/lowlighter/metrics)（同为 MIT）的
架构思路，但未复用其代码，是针对 CNB Open API 的独立实现。

## 参考

- [lowlighter/metrics](https://github.com/lowlighter/metrics) —— 本项目的思路来源
- [CNB Open API](https://api.cnb.cool)
- [CNB 插件制作](https://docs.cnb.cool/zh/build/create-plugin.md)
- [CNB 定时任务](https://docs.cnb.cool/zh/build/crontab.md)