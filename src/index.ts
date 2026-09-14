#!/usr/bin/env node
/**
 * cnb-metrics for CNB —— 插件入口。
 *
 * 参数（CNB 插件 settings -> PLUGIN_* 环境变量）：
 *   username   目标用户名（默认取 CNB_BUILD_USER / CNB_REPO_SLUG owner）
 *   token      CNB 访问令牌（默认取流水线内置 CNB_TOKEN）
 *   template   模板名，默认 classic
 *   plugins    插件列表，逗号分隔，默认 base
 *   output     输出文件，默认 cnb-metrics.svg
 *   theme      light | dark
 *   width      画布宽度，默认 480
 *   mock       true 时使用 mock 数据，便于本地无令牌调试
 *
 * 插件并发拉取数据（相互无依赖），按声明顺序渲染。
 */

import fs from "node:fs/promises"
import path from "node:path"

import { loadConfig } from "./config.ts"
import { createApi } from "./api.ts"
import { createMockApi } from "./mock.ts"
import * as utils from "./utils.ts"
import { pluginOptions, describeInputs } from "./inputs.ts"
import { resolve, available } from "./plugins/index.ts"
import { renderSvg, renderPartial, listTemplates } from "./renderer.ts"
import type { Section } from "./types.ts"

async function main(): Promise<void> {
  const config = loadConfig()

  if (!config.username) {
    throw new Error("缺少参数 username：请在 settings 中指定，或使用 CNB 内置变量")
  }

  const templates = await listTemplates()
  if (!templates.includes(config.template)) {
    throw new Error(`未知模板 "${config.template}"（可用: ${templates.join(", ")}）`)
  }

  const plugins = resolve(config.plugins)
  const api = config.mock ? createMockApi() : createApi({ endpoint: config.endpoint, token: config.token, timeout: config.timeout })

  if (config.mock) {
    console.log("[cnb-metrics] mock 模式：使用假数据，不请求 CNB API")
  } else if (!config.token) {
    console.warn("[cnb-metrics] 未检测到 CNB_TOKEN，调用 Open API 将返回 401")
  }

  // 并发拉取数据：插件间无依赖，总耗时由累加降为最大值。
  // allSettled 保证结果与 plugins 同序，后续按声明顺序渲染，卡片顺序不会抖动。
  console.log(`[cnb-metrics] 并发拉取 ${plugins.length} 个插件的数据 ...`)
  const prepared = await Promise.allSettled(
    plugins.map(async plugin => {
      console.log(`[cnb-metrics] 插件 ${plugin.name} 开始拉取数据`)
      return plugin.prepare({ api, config, utils, options: pluginOptions(plugin) })
    }),
  )

  const sections: Section[] = []
  const warnings: string[] = []

  // 渲染阶段的失败也要隔离：此前只有 prepare 被包在 try 里，
  // 模板写错会让整个程序崩溃，与「单个插件失败不影响整体」的设计不符。
  for (const [index, result] of prepared.entries()) {
    const plugin = plugins[index]

    if (result.status === "rejected") {
      const message = result.reason?.message ?? String(result.reason)
      console.error(`[cnb-metrics] 插件 ${plugin.name} 取数失败: ${message}`)
      console.error(`[cnb-metrics] ${plugin.name} 参数: ${describeInputs(plugin).join("; ") || "（无）"}`)
      warnings.push(`${plugin.name}: ${message}`)
      continue
    }

    try {
      sections.push(await renderPartial({ template: config.template, plugin, data: result.value }))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[cnb-metrics] 插件 ${plugin.name} 渲染失败: ${message}`)
      warnings.push(`${plugin.name}: ${message}`)
    }
  }

  if (!sections.length) {
    throw new Error(`没有可渲染的插件（已尝试: ${config.plugins.join(", ")}）`)
  }

  const footer = `Last updated ${new Date().toISOString().slice(0, 19).replace("T", " ")} UTC · cnb-metrics for CNB`
  const { svg, height } = await renderSvg({
    template: config.template,
    sections,
    width: config.width,
    theme: config.theme,
    footer,
    warnings,
    padding: config.padding,
    gap: config.gap,
  })

  const output = path.resolve(process.cwd(), config.output)
  await fs.mkdir(path.dirname(output), { recursive: true })
  await fs.writeFile(output, svg, "utf8")

  console.log(`[cnb-metrics] 已生成 ${output} (${config.width}x${height}, ${sections.length} 个插件)`)
  if (warnings.length) console.warn(`[cnb-metrics] 警告: ${warnings.join(" | ")}`)

  // 供流水线 exports 导出
  console.log(`##[set-output svg_path=${config.output}]`)
  console.log(`##[set-output svg_width=${config.width}]`)
  console.log(`##[set-output svg_height=${height}]`)
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(`[cnb-metrics] 失败: ${message}`)
  console.error(`[cnb-metrics] 可用插件: ${available.join(", ")}`)
  process.exit(1)
})
