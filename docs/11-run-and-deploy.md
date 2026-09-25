# 11 · 运行与部署

## 环境要求

- Node.js **≥ 22.18**（依赖原生 TypeScript 类型剥离；运行期还用到原生 `fetch` 与 `AbortSignal.timeout`）
- 无需构建步骤：`node src/index.ts` 直接运行

```bash
git clone <repo>
cd cnb-metrics
npm install
```

---

## 本地运行

参数通过 `PLUGIN_*` 环境变量注入（模拟流水线行为）。

```bash
# 无令牌调试（mock 数据）
PLUGIN_USERNAME=h1s97x PLUGIN_MOCK=true PLUGIN_OUTPUT=./cnb-metrics.svg node src/index.ts

# 指定插件与参数
PLUGIN_USERNAME=h1s97x PLUGIN_MOCK=true \
  PLUGIN_PLUGINS=base,calendar PLUGIN_CALENDAR_LIMIT=26 \
  PLUGIN_OUTPUT=./cnb-metrics.svg node src/index.ts

# 真实数据（需要访问令牌）
CNB_TOKEN=<your-token> PLUGIN_USERNAME=h1s97x node src/index.ts

# 指定模板与主题
PLUGIN_USERNAME=h1s97x PLUGIN_MOCK=true PLUGIN_TEMPLATE=terminal PLUGIN_THEME=dark node src/index.ts
```

产物合法性可顺带验证：

```bash
python3 -c "import xml.dom.minidom as m; m.parse('cnb-metrics.svg')"
```

## Docker 运行

```bash
docker build -t cnb-metrics .
docker run --rm -e PLUGIN_USERNAME=h1s97x -e PLUGIN_MOCK=true \
  -v $(pwd):/workspace -w /workspace cnb-metrics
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
    - name: generate cnb-metrics
      stages:
        - name: cnb-metrics
          image: docker.cnb.cool/<group>/cnb-metrics:latest
          settings:
            username: h1s97x
            template: classic
            plugins: base, calendar, stacks
            calendar_limit: 26
            calendar_metric: score
            stacks_limit: 6
            theme: dark
            output: cnb-metrics.svg
        - name: commit and push
          script: |
            git config user.name cnb
            git config user.email cnb@cnb.cool
            git add cnb-metrics.svg
            git diff --quiet --cached || git commit -m "chore: update cnb-metrics"
            git push
```

要点：

- 定时任务的配置 key 为 `"crontab: <POSIX cron>"`，时区 `Asia/Shanghai`，最小间隔 5 分钟
- 执行身份是**最后修改该 crontab 配置并推送**的用户
- 插件容器默认把工作区映射为工作目录，`output` 写相对路径即可落在仓库里
- **无需配置令牌**：流水线内置的 `CNB_TOKEN` 自动生效

然后在 README 里引用：

```markdown
![cnb-metrics](./cnb-metrics.svg)
```

## 参数速查

`settings` 中的 key 会转为大写并加 `PLUGIN_` 前缀注入容器。

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `username` | string | `CNB_BUILD_USER` → `CNB_REPO_SLUG` owner | 目标用户名 |
| `token` | string | `CNB_TOKEN` | 访问令牌 |
| `template` | string | `classic` | `classic` / `terminal` |
| `plugins` | 数组 | `base` | 插件列表，逗号分隔 |
| `output` | string | `cnb-metrics.svg` | 输出文件（相对工作区） |
| `theme` | string | `light` | `light` / `dark` |
| `width` | number | `480` | 画布宽度 |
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
| `svg_path` | 输出文件路径（同 `output`） |
| `svg_width` | 画布宽度 |
| `svg_height` | 画布高度（按插件声明高度累加得出） |

```yaml
- name: cnb-metrics
  image: docker.cnb.cool/<group>/cnb-metrics:latest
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

---

## 故障排查

### 匿名调用返回 401

```
[cnb-metrics] 未检测到 CNB_TOKEN，调用 Open API 将返回 401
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
