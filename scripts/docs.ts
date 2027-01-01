#!/usr/bin/env node
/**
 * 文档生成器：从插件的 inputs 声明生成参数表，回填到各插件 README，并生成 action.yml。
 *
 * 为什么要生成而不是手写：上游 lowlighter/metrics 用构建脚本从 metadata.yml
 * 生成插件 README 与 action.yml。我们同样坚持「单一事实来源」——
 * 参数只在插件的 inputs 里声明一次，文档与 Action 输入项由脚本生成，
 * 避免改了默认值却忘了改文档、或 action.yml 里漏掉新参数。
 *
 * 用法：
 *   node scripts/docs.ts          # 生成（会修改 README 与 action.yml）
 *   node scripts/docs.ts --check  # 只校验是否过期，不改文件（用于 CI）
 */

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { registry } from "../src/plugins/index.ts"
import type { InputSpec, Plugin } from "../src/types.ts"

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const PLUGINS_DIR = path.join(ROOT, "src", "plugins")
const ACTION = path.join(ROOT, "action.yml")

const OPEN = "<!--options-->"
const CLOSE = "<!--/options-->"

/** 环境变量名：与 src/inputs.ts 的 normalize 保持一致 */
const normalize = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, "_")

const formatDefault = (value: unknown): string =>
  value === undefined ? "—" : typeof value === "string" ? `"${value}"` : `\`${value}\``

/** 取值约束的文案：README 表格与 action.yml 的 description 共用 */
function constraints(spec: InputSpec): string {
  return [
    spec.values?.length ? `可选：${spec.values.map(v => `\`${v}\``).join(" / ")}` : null,
    spec.min !== undefined ? `≥ ${spec.min}` : null,
    spec.max !== undefined ? `≤ ${spec.max}` : null,
  ].filter(Boolean).join("，")
}

/** 生成单个插件的参数表；无 inputs 时返回提示 */
function renderOptions(plugin: Plugin): string {
  const inputs = plugin.inputs ?? {}
  const entries = Object.entries(inputs)

  if (!entries.length) {
    return "\n_该插件没有可配置参数。_\n"
  }

  const rows = entries.map(([name, spec]) => {
    const envKey = `PLUGIN_${normalize(plugin.name)}_${normalize(name)}`
    const limit = constraints(spec)

    return [
      `| \`${name}\` | \`${envKey}\` | ${spec.type ?? "string"} | ${formatDefault(spec.default)} | ${spec.description ?? "—"}${limit ? `<br>${limit}` : ""} |`,
    ].join("\n")
  })

  return [
    "",
    "| 参数 | 环境变量 | 类型 | 默认 | 说明 |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n")
}

/** 替换两个标记之间的内容 */
function replaceBlock(content: string, rendered: string): string {
  const start = content.indexOf(OPEN)
  const end = content.indexOf(CLOSE)
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`缺少 ${OPEN} / ${CLOSE} 标记，无法生成参数表`)
  }
  return `${content.slice(0, start)}${OPEN}\n${rendered}\n${content.slice(end)}`
}

/**
 * action.yml 里与插件无关的输入项。
 *
 * 命名对齐上游 lowlighter/metrics（token / user / filename / output_action /
 * committer_* / use_mocked_data / use_prebuilt_image / config_order），
 * 迁移过来的 workflow 不用改 key；上游有而我们没有的能力（gist、pull-request、
 * markdown 缓存、Puppeteer 渲染等）不声明，避免「填了没反应」。
 */
const CORE_INPUTS: Array<{ name: string; description: string; default?: string; required?: boolean }> = [
  { name: "token", description: "读取数据用的令牌。GitHub GraphQL 必须带令牌；读私有贡献或组织数据需自备 classic PAT。", required: true },
  { name: "user", description: "目标用户名，缺省取仓库 owner。" },
  { name: "filename", description: "输出文件名：`*` 替换成 svg，无扩展名时补 .svg。" },
  { name: "template", description: "模板名（classic / terminal）。", default: "classic" },
  { name: "output_action", description: "生成后做什么：none 只落盘；commit 提交并推送（需先 actions/checkout）。", default: "commit" },
  // inputs 段（default 与 description 都算）不能出现 ${{ }} 表达式：Actions 加载 action.yml 时
  // 只认 inputs 上下文，写 github.token 会直接报「Unrecognized named-value: 'github'」，
  // 整个 Action 无法加载。缺省值改由 step 的 env（PROFILE_METRICS_COMMITTER_TOKEN）注入，见 renderAction。
  { name: "committer_token", description: "推送用的令牌，留空时用 workflow 自带令牌（github.token）。" },
  { name: "committer_branch", description: "提交到的分支，缺省为当前分支；与当前分支不一致时直接失败，避免误改分支。" },
  { name: "committer_message", description: "提交信息。", default: "Update profile metrics" },
  { name: "use_mocked_data", description: "用假数据渲染，不请求 API（验证流水线用）。", default: "false" },
  { name: "use_prebuilt_image", description: "拉取 GHCR 预构建镜像；设为 false 时用 action 自身目录构建（fork 仓用）。", default: "true" },
  { name: "config_order", description: "插件顺序，逗号分隔；未列出的已启用插件保持声明顺序。" },
  { name: "platform", description: "数据源：github 或 cnb。", default: "github" },
  { name: "output_dir", description: "多卡片模式的输出目录。", default: "profile-metrics" },
  { name: "theme", description: "主题模式：light 或 dark（同时给了 themes 时以 themes 为准）。", default: "light" },
  { name: "themes", description: "一次产出多个主题版本，逗号分隔（如 light,dark）。" },
  { name: "preset", description: "配色预设：github / tokyonight / gruvbox / radical / transparent。", default: "github" },
  { name: "accent", description: "自定义主色（#rgb / #rrggbb），留空沿用预设强调色。" },
  { name: "width", description: "画布宽度（像素），缺省 480（与上游一致；内容按 390 设计宽排布后整体缩放）。" },
  { name: "raw_base", description: "成品目录的对外 raw 地址前缀（拼 <picture> 深色源用），缺省按平台变量推算。" },
  { name: "config", description: "补充 PLUGIN_* 环境变量，每行一条 KEY=VALUE；未声明为 input 的参数走这里（如多卡片模式）。" },
]

/** YAML 双引号字符串：description 里常有冒号与 #，必须转义 */
const yaml = (value: string): string => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`

function renderInput(
  name: string,
  description: string,
  { default: fallback, required }: { default?: string; required?: boolean } = {},
): string {
  const lines = [`  ${name}:`, `    description: ${yaml(description)}`]
  if (required) lines.push("    required: true")
  if (fallback !== undefined) lines.push(`    default: ${yaml(fallback)}`)
  return lines.join("\n")
}

/**
 * 生成 action.yml。
 *
 * 插件输入项由 registry 展开成 `plugin_<插件>`（启用开关）与 `plugin_<插件>_<参数>`，
 * 运行时由 action/run.sh 映射到 `PLUGIN_<插件>_<参数>` 环境变量 ——
 * 与 CNB 插件 settings 的映射一致，两边共用同一套参数名。
 */
function renderAction(): string {
  const pluginNames = Object.keys(registry)
  const blocks: string[] = []

  blocks.push([
    "# 本文件由 scripts/docs.ts 生成，请勿手改。",
    "# 改了插件 inputs 之后运行 `npm run docs` 重新生成（CI 用 `npm run docs:check` 校验）。",
    "# 输入项命名对齐上游 lowlighter/metrics：token / user / filename / output_action /",
    "# committer_* / use_mocked_data / use_prebuilt_image / plugin_<插件>[_<参数>]。",
    "",
    "name: profile-metrics",
    `description: ${yaml("生成 GitHub / CNB 个人主页指标卡片（纯 SVG，不依赖 Puppeteer）")}`,
    "author: h1s97x",
    "branding:",
    "  icon: activity",
    "  color: blue",
    "",
    "inputs:",
  ].join("\n"))

  blocks.push(CORE_INPUTS.map(input => renderInput(input.name, input.description, input)).join("\n"))

  const inputNames = CORE_INPUTS.map(input => input.name)
  const pluginBlocks: string[] = []
  for (const [name, plugin] of Object.entries(registry)) {
    const enableName = `plugin_${name}`
    inputNames.push(enableName)
    pluginBlocks.push(renderInput(enableName, `启用 ${name} 插件（yes / true 开启）；与 config_order 一起决定插件列表与顺序。`))
    for (const [option, spec] of Object.entries(plugin.inputs ?? {})) {
      const limit = constraints(spec)
      const detail = [
        `${name}.${option}：${spec.description ?? "—"}`,
        `类型 ${spec.type ?? "string"}，默认 ${formatDefault(spec.default)}`,
        limit,
      ].filter(Boolean).join("；")
      const optionName = `plugin_${name}_${option}`
      inputNames.push(optionName)
      pluginBlocks.push(renderInput(optionName, detail))
    }
  }
  blocks.push(pluginBlocks.join("\n"))

  blocks.push([
    "",
    "runs:",
    "  using: composite",
    "  steps:",
    "    - name: profile-metrics",
    "      shell: bash",
    "      env:",
    `        PROFILE_METRICS_PLUGINS: ${yaml(pluginNames.join(" "))}`,
    "        PROFILE_METRICS_ACTION_PATH: ${{ github.action_path }}",
    // committer_token 留空时回退到 workflow 自带令牌（表达式只能写在 step 里，不能写在 inputs.default）
    "        PROFILE_METRICS_COMMITTER_TOKEN: ${{ inputs.committer_token || github.token }}",
    // composite action 的 step 不会自动注入 INPUT_* 环境变量（实测：token / config / themes 全部读不到，
    // 表现为「未检测到 GITHUB_TOKEN」+ 退回单卡片默认插件），必须在这里逐个声明。
    ...inputNames.map(name => `        INPUT_${name.toUpperCase()}: \${{ inputs.${name} }}`),
    '      run: bash "${{ github.action_path }}/action/run.sh"',
    "",
  ].join("\n"))

  return blocks.join("\n")
}

async function main(): Promise<void> {
  const checkOnly = process.argv.includes("--check")
  let stale = 0

  for (const [name, plugin] of Object.entries(registry)) {
    const readme = path.join(PLUGINS_DIR, name, "README.md")

    let content: string
    try {
      content = await fs.readFile(readme, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        console.warn(`[docs] 跳过 ${name}：缺少 ${path.relative(ROOT, readme)}`)
        continue
      }
      throw error
    }

    const updated = replaceBlock(content, renderOptions(plugin))
    if (updated === content) {
      console.log(`[docs] ${name}：参数表已是最新`)
      continue
    }

    stale++
    if (checkOnly) {
      console.error(`[docs] ${name}：参数表已过期，请运行 npm run docs`)
    } else {
      await fs.writeFile(readme, updated, "utf8")
      console.log(`[docs] ${name}：参数表已更新`)
    }
  }

  // action.yml 与插件 inputs 同源：新增参数忘了重新生成时，Action 会悄悄忽略它
  const generated = renderAction()
  let current = ""
  try {
    current = await fs.readFile(ACTION, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }

  if (generated === current) {
    console.log("[docs] action.yml 已是最新")
  } else {
    stale++
    if (checkOnly) {
      console.error("[docs] action.yml 已过期，请运行 npm run docs")
    } else {
      await fs.writeFile(ACTION, generated, "utf8")
      console.log("[docs] action.yml 已更新")
    }
  }

  if (checkOnly && stale > 0) {
    console.error(`\n[docs] ${stale} 处文档已过期`)
    process.exit(1)
  }
  if (checkOnly) {
    console.log("[docs] 全部文档均为最新")
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(`[docs] 失败: ${message}`)
  process.exit(1)
})
