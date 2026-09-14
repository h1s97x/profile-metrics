#!/usr/bin/env node
/**
 * 文档生成器：从插件的 inputs 声明生成参数表，回填到各插件 README。
 *
 * 为什么要生成而不是手写：上游 lowlighter/metrics 用构建脚本从 metadata.yml
 * 生成插件 README（<!--options--> 标记之间）。我们同样坚持「单一事实来源」——
 * 参数只在插件的 inputs 里声明一次，文档由脚本生成，
 * 避免改了默认值却忘了改文档。
 *
 * 用法：
 *   node scripts/docs.ts          # 生成（会修改 README）
 *   node scripts/docs.ts --check  # 只校验是否过期，不改文件（用于 CI）
 */

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { registry } from "../src/plugins/index.ts"
import type { Plugin } from "../src/types.ts"

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const PLUGINS_DIR = path.join(ROOT, "src", "plugins")

const OPEN = "<!--options-->"
const CLOSE = "<!--/options-->"

/** 环境变量名：与 src/inputs.ts 的 normalize 保持一致 */
const normalize = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, "_")

const formatDefault = (value: unknown): string =>
  value === undefined ? "—" : typeof value === "string" ? `"${value}"` : `\`${value}\``

/** 生成单个插件的参数表；无 inputs 时返回提示 */
function renderOptions(plugin: Plugin): string {
  const inputs = plugin.inputs ?? {}
  const entries = Object.entries(inputs)

  if (!entries.length) {
    return "\n_该插件没有可配置参数。_\n"
  }

  const rows = entries.map(([name, spec]) => {
    const envKey = `PLUGIN_${normalize(plugin.name)}_${normalize(name)}`
    const constraints = [
      spec.values?.length ? `可选：${spec.values.map(v => `\`${v}\``).join(" / ")}` : null,
      spec.min !== undefined ? `≥ ${spec.min}` : null,
      spec.max !== undefined ? `≤ ${spec.max}` : null,
    ].filter(Boolean).join("，")

    return [
      `| \`${name}\` | \`${envKey}\` | ${spec.type ?? "string"} | ${formatDefault(spec.default)} | ${spec.description ?? "—"}${constraints ? `<br>${constraints}` : ""} |`,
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

  if (checkOnly && stale > 0) {
    console.error(`\n[docs] ${stale} 个插件的文档已过期`)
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
