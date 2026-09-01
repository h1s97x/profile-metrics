# classic 模板

默认模板。单列纵向排布，类 GitHub 卡片风格，支持 light / dark 双主题。

## 文件

```
src/templates/classic/
├── image.svg.ejs         SVG 外壳：根元素、样式、foreignObject、告警块、页脚
├── style.css             样式（含主题变量）
└── partials/<插件名>.ejs  每个插件一个渲染片段
```

## 主题变量

样式通过 CSS 自定义属性实现主题切换，插件片段应复用这些变量而非硬编码颜色：

| 变量 | 用途 | light | dark |
| --- | --- | --- | --- |
| `--bg` | 背景 | `#ffffff` | `#0d1117` |
| `--fg` | 主文字 | `#1f2328` | `#e6edf3` |
| `--muted` | 次要文字 | `#656d76` | `#8b949e` |
| `--border` | 边框 | `#d0d7de` | `#30363d` |
| `--accent` | 强调色 | `#0969da` | `#58a6ff` |
| `--card` | 卡片底色 / 进度条槽 | `#f6f8fa` | `#161b22` |
| `--cal-0` ~ `--cal-4` | 热力图色阶 | 见 `style.css` | 见 `style.css` |

主题由根元素上的 `theme-light` / `theme-dark` 类切换（`theme` 参数）。

## 插件片段约定

模板按**插件名**查找片段：`partials/<插件名>.ejs`。
插件不声明自己用哪个片段，否则插件就得知道自己被哪些模板渲染 —— 新增模板时要回头改所有插件。

片段可用变量：

| 变量 | 说明 |
| --- | --- |
| `data` | 插件 `prepare()` 的返回值 |
| `height` | 插件 `height(data)` 的结果 |
| `plugin` | 插件模块本身 |

## 两条硬性约定

**1. 必须显式声明高度**

```ejs
<section class="plugin-x" style="height:<%= height %>px">
```

高度契约的前提是 HTML 实际高度与插件声明一致（本项目不引入 Puppeteer 实测）。
用 `auto` 会导致累加出错，出现空白或裁切。

**2. 宽度需自行把控**

可用宽度 = `width - 32`（画布左右内边距各 16）。超出不会裁切，但会挤压布局。
尺寸随内容变化的部分（如热力图格子）建议在 `prepare()` 中按可用宽度算好。

## 新增模板

在 `src/templates/` 下建同名目录，包含 `image.svg.ejs` 与 `style.css`，
再用 `template: <name>` 指定即可。插件片段按插件名查找，因此**新模板只需提供
自己支持的插件片段**，未提供的插件会报明确错误而非崩溃：

```
模板 "x" 未提供 calendar 的渲染片段（缺少 partials/calendar.ejs）
```
