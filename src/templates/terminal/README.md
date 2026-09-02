# terminal 模板

终端风格：等宽字体、`$` 命令提示符、用 `█` / `░` 画进度条，活跃度用终端配色。

**用途**：验证「模板与插件解耦」—— 同一个插件在两个模板下呈现完全不同，
但**高度完全一致**（见下节）。

## 文件

```
src/templates/terminal/
├── image.svg.ejs         SVG 外壳（与 classic 同构，仅根元素多一个 term 类）
├── style.css             终端配色与等宽字体
└── partials/             4 个插件各有独立呈现
```

## 高度由插件决定，模板不能改

这是本项目最容易误解的一点，也是本模板存在的意义。

同一份数据、同样的 4 个插件：

| 模板 | 卡片高度 | 说明 |
| --- | --- | --- |
| `classic` | 778 | 头像卡片布局 |
| `terminal` | **778** | 命令行输出布局 |

高度一致，因为 `height(data)` 是**插件**声明的，模板只是渲染方。
这与上游不同：上游用 Puppeteer 实测 `#metrics-end` 的 Y 偏移，
高度由模板决定（所以它的 terminal 能加窗口标题栏）。

**代价**：本模板的 partial 必须自己适配插件声明的高度，不能自由增删行。
因此：

- 日历的命令标题行被压到 12px（只放得下 9px 字号），才能与 classic 的月份标签行对齐
- `base` 的身份区用 `flex: 1` 填满剩余空间，而不是写死行高 ——
  `sections` 不同则可用高度不同，写死就会错位

想加终端窗口标题栏（上游那种 `─ □ ✕`）就得改渲染器的高度公式，
目前不做：终端风格的辨识度靠字体与提示符，不靠窗口栏。

## 主题变量

与 classic 同名变量，取值不同（终端配色）：

| 变量 | 用途 | light | dark |
| --- | --- | --- | --- |
| `--bg` / `--fg` | 背景 / 主文字 | 同 classic | 同 classic |
| `--prompt` | `$` 提示符 | `#0969da` | `#3fb950`（绿） |
| `--comment` | 注释 `#` | `#8b949e` | `#6e7681` |
| `--bar` / `--bar-bg` | 进度条 `█` / `░` | `#0969da` / `#d8dee4` | `#3fb950` / `#21262d` |
| `--cal-0` ~ `--cal-4` | 活跃度色阶 | 蓝绿系 | 终端绿系 |

CLASS 名带 `term-` 前缀，与 classic 的样式互不干扰。

## 插件呈现对照

| 插件 | classic | terminal |
| --- | --- | --- |
| `base` | 头像 + 昵称 + 统计条 | `$ whoami` + 文本行 + 统计短语 |
| `pinned` | 卡片列表 + 语言色点 | `$ ls ~/pinned` + 单行条目 |
| `calendar` | 色块热力图 + 月份标签 | `$ activity --metric=x` + 色块 + 图例 |
| `stacks` | div 进度条 | `███░░░` 字符条 |

## 用法

```yaml
settings:
  username: h1s97x
  template: terminal
  theme: dark
  plugins: base, pinned, calendar, stacks
```

## 相关

- [模板总览](../README.md)
- [classic 模板](../classic/README.md)
