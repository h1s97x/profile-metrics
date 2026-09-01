# metrics

生成 CNB 个人 Profile 数据卡片（SVG）的流水线插件，思路源自
[lowlighter/metrics](https://github.com/lowlighter/metrics)，针对 CNB Open API 重写。

> **命名约定**：仓库 / 镜像 / 目录统一叫 `metrics`（在 CNB 内由 `<group>/metrics` 区分，无需前缀）。
> 需要与外部区分时（文档、issue、生成的图片内）写作 **metrics for CNB**，
> 提及上游时写全称 `lowlighter/metrics`。

## 与 lowlighter/metrics 的差异

| 维度 | lowlighter/metrics | metrics for CNB |
| --- | --- | --- |
| 数据源 | GitHub GraphQL / REST | CNB Open API（`https://api.cnb.cool`） |
| 渲染 | EJS + **Puppeteer** 实测高度 | 纯 EJS，**插件声明高度**后累加 |
| 产物体积 | 内嵌 base64 字体，数百 KB | 系统字体栈，仅内联头像，约 4 KB |
| 分发 | GitHub Action | CNB 流水线插件（Docker 镜像） |

### 为什么不引入 Puppeteer

上游在 `image.svg` 中写死 `height="99999"`，再用 Puppeteer 读取 `#metrics-end` 的 Y 偏移来回填真实高度。
本插件不做浏览器渲染，改为**高度契约**：每个插件导出 `height(data)`，其 partial 用内联 `style="height:Npx"`
保证 HTML 实际高度与声明一致，累加即得精确总高。代价是插件需自行维护高度，收益是镜像从 ~1GB 降到 ~120MB、
渲染耗时从秒级降到毫秒级。

## 参数

`settings` 中的 key 会转为大写并加 `PLUGIN_` 前缀注入容器（CNB 插件规范）。

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `username` | string | `CNB_BUILD_USER` | 目标用户名 |
| `token` | string | `CNB_TOKEN` | 访问令牌，流水线内置临时令牌即可 |
| `template` | string | `classic` | 模板名 |
| `plugins` | 数组 | `base` | 插件列表，逗号分隔 |
| `output` | string | `metrics.svg` | 输出文件（相对工作区） |
| `theme` | string | `light` | `light` / `dark` |
| `width` | number | `480` | 画布宽度 |
| `mock` | bool | `false` | 用假数据渲染，便于本地无令牌调试 |
| `timeout` | number | `15000` | API 超时（毫秒） |

输出变量：`svg_path`、`svg_width`、`svg_height`，配合 `exports` 供后续 Job 使用。

### 插件参数

每个插件用 `inputs` 自描述参数，按 `PLUGIN_<插件名>_<参数名>` 读取，
写法同上表（布尔值接受 `true/on/yes/1`，数组以逗号分隔）：

```yaml
settings:
  plugins: base
  base_inline_avatar: false   # -> PLUGIN_BASE_INLINE_AVATAR
```

参数做类型校验与枚举/范围校验，取值非法时报错并列出该插件支持的全部参数；
出现未声明的参数（拼写错误）会打印警告并忽略，不会静默生效。

## 使用示例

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
            plugins: base, calendar
            calendar_limit: 26
            calendar_metric: score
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

> 定时任务的配置 key 为 `"crontab: <POSIX cron>"`，时区为 `Asia/Shanghai`，最小间隔 5 分钟。

## 插件

| 插件 | 状态 | 数据源 | 参数 |
| --- | --- | --- | --- |
| `base` | ✅ | `GET /users/{username}`：头像 / 昵称 / bio / 关注数 / 仓库数 / Star 数 | `base_inline_avatar` |
| `calendar` | ✅ | `GET /users/{username}/calendar`：活跃度热力图 | `calendar_limit`、`calendar_metric` |

`calendar_limit` 为显示周数，`0` 表示按可用宽度自动填满（480 宽为 53 周、6px 格子）；
调小可获得更大的格子（如 `26` 周为 12px）。
`calendar_metric` 可选 `commits`（默认）/`pr`/`issues`/`score`/`all`。

> CNB 的 `score` 是独立于 commit 的活跃分。实测 `{"score":5,"commit_count":0}` 这类数据很常见，
> 若想反映"当天是否在平台上活跃"，`score` 比 `commits` 更合适。

新增插件：在 `src/plugins/` 下建模块，导出：

| 字段 | 说明 |
| --- | --- |
| `name` | 插件名，同时决定参数前缀与 partial 文件名 |
| `height(data)` | 声明渲染高度，用于累加总高（见"为什么不引入 Puppeteer"一节） |
| `inputs` | 可选，参数自描述 |
| `prepare({api, config, utils, options})` | 拉取并整理数据，返回传给模板的对象 |

然后在 `src/plugins/index.js` 注册，并在 `src/templates/classic/partials/` 加同名 partial。

## 本地开发

```bash
npm install

# 无令牌调试（mock 数据）
PLUGIN_USERNAME=h1s97x PLUGIN_MOCK=true PLUGIN_OUTPUT=./metrics.svg node src/index.js

# 真实数据（需要访问令牌）
CNB_TOKEN=<your-token> PLUGIN_USERNAME=h1s97x node src/index.js

# 镜像测试
docker build -t metrics .
docker run --rm -e PLUGIN_USERNAME=h1s97x -e PLUGIN_MOCK=true -v $(pwd):/workspace -w /workspace metrics
```

## 注意事项

- CNB Open API **必须鉴权**，匿名调用返回 `401`。流水线内直接用内置 `CNB_TOKEN`（具备 `account-profile:r`）。
- 公开仓库的流水线令牌只能访问公开数据，私有贡献不会计入。
- CNB 仓库接口**不提供语言字节数**，只有主/次语言名与颜色，
  因此语言统计需按「仓库数」而非「代码字节数」计算（与上游口径不同）。
- 日历接口**只返回有活动的日期**，缺失日期由插件补零；且未填充完整一年，
  历史年份可能返回空对象，热力图按实际返回范围渲染。
