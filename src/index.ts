#!/usr/bin/env node
/**
 * profile-metrics —— 插件入口（CNB 插件 / GitHub Action 共用）。
 *
 * 输出单位是**卡片**：一张卡片 = 一个 SVG。配了 `cards` 就一次产出多张，
 * 每张卡自己声明插件，README 里用 align=left/right 拼成两列（见 embed.ts）。
 * 不配 `cards` 时退回单卡片模式，沿用 `plugins` / `output`。
 *
 * 参数（CNB 插件 settings / Action inputs -> PLUGIN_* 环境变量）：
 *   platform     数据源平台 cnb | github（默认按环境变量推断）
 *   username     目标用户名（CNB 默认取 CNB_BUILD_USER / CNB_REPO_SLUG owner；GitHub 默认取仓库 owner）
 *   token        访问令牌（CNB 默认取流水线内置 CNB_TOKEN；GitHub 默认取 GITHUB_TOKEN）
 *   template     模板名，默认 classic
 *   plugins      单卡片模式的插件列表，逗号分隔，默认 base
 *   cards        多卡片模式的卡片名列表，逗号分隔（顺序即拼图顺序）
 *   card_<名>_plugins       该卡片的插件列表
 *   card_<名>_<插件>_<参数>  卡片级参数，覆盖全局同名参数
 *   output       单卡片模式的输出文件，默认 profile-metrics.svg
 *   output_dir   多卡片模式的输出目录，默认 profile-metrics
 *   align_height 多张卡片统一高度（取最大值，短的补白），默认 true
 *   theme        light | dark
 *   width        画布宽度，默认 480（与上游一致；内容按 390 设计宽排布后整体等比缩放）
 *   mock         true 时使用 mock 数据，便于本地无令牌调试
 *
 * 取数按「插件 + 参数」去重后并发：同一插件被多张卡片用到时只请求一次。
 */

import fs from "node:fs/promises"
import fsSync from "node:fs"
import path from "node:path"

import { loadConfig } from "./config.ts"
import { createApi } from "./api.ts"
import { createGithubApi } from "./github.ts"
import { createMockApi } from "./mock.ts"
import * as utils from "./utils.ts"
import { pluginOptions, describeInputs, cardEnv, normalize } from "./inputs.ts"
import { resolve, available } from "./plugins/index.ts"
import { renderSvg, renderPartial, listTemplates, canvasHeight } from "./renderer.ts"
import { buildEmbed, PLACEHOLDER_SVG } from "./embed.ts"
import type { Api } from "./api.ts"
import type { Card, Config, Plugin, Section } from "./types.ts"

/**
 * 卡片里的一项。
 *
 * 参数解析是同步且会抛错的（取值非法、类型不符），而它被提到了并发取数之外 ——
 * 不去重就无从知道「哪些卡片能共用一份数据」。因此解析失败也要落成一项，
 * 否则单个插件参数写错会中断整轮运行，与「失败只影响该插件」的设计不符。
 */
type PlanItem =
  | { kind: "task"; plugin: Plugin; key: string }
  | { kind: "error"; plugin: Plugin; message: string }

interface CardPlan {
  card: Card
  items: PlanItem[]
}

/**
 * 待渲染的卡片。
 * 未配置 `cards` 时构造一张匿名卡，名字取自 output 文件名，行为与旧版一致。
 */
function selectCards(config: Config): Card[] {
  if (!config.cards.length) {
    const name = path.basename(config.output).replace(/\.svg$/i, "") || "profile-metrics"
    return [{ name, plugins: config.plugins }]
  }

  return config.cards.filter(card => {
    if (card.plugins.length) return true
    console.warn(`[profile-metrics] 卡片 ${card.name} 未配置 card_${card.name}_plugins，已跳过`)
    return false
  })
}

/** 打印接口调用统计：同源插件被拆到不同卡片时，缓存也救不回来 */
function reportUsage(api: Api): void {
  const usage = api.usage?.() ?? []

  for (const entry of usage) {
    if (entry.calls < 2) continue
    const reused = entry.calls - entry.fetches
    console.log(`[profile-metrics] ${entry.pathname}: 调用 ${entry.calls} 次 / 网络 ${entry.fetches} 次`
      + (reused > 0 ? `（缓存复用 ${reused} 次）` : ""))
  }

  // 参数不同 → URL 不同 → 缓存不命中。只能靠「放进同一张卡」来消除
  const duplicated = usage.filter(entry => entry.fetches > 1)
  if (duplicated.length) {
    console.warn(`[profile-metrics] 这些接口被不同参数请求了多次: ${duplicated.map(x => `${x.pathname}(${x.fetches})`).join(", ")}`)
    console.warn("[profile-metrics] 把用到它们的插件放进同一张卡片，可让它们复用同一份数据")
  }
}

/**
 * 导出一个输出变量。
 *
 * CNB 流水线认 `##[set-output key=value]`；GitHub Actions 早已弃用该写法，改读
 * `$GITHUB_OUTPUT` 文件 —— 两边都写，Action 包装脚本（action/run.sh）再把前者
 * 翻成后者。写文件失败只告警：产物已经落盘，不能因为导出通道写不进去就让整轮失败。
 */
function exportOutput(key: string, value: string): void {
  console.log(`##[set-output ${key}=${value}]`)

  const file = process.env.GITHUB_OUTPUT
  if (!file) return
  try {
    fsSync.appendFileSync(file, `${key}=${value}\n`, "utf8")
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[profile-metrics] 写入 GITHUB_OUTPUT 失败（${key}）: ${message}`)
  }
}

async function main(): Promise<void> {
  const config = loadConfig()
  const brand = config.platform === "github" ? "GitHub" : "CNB"

  if (!config.username) {
    throw new Error(`缺少参数 username：请在 settings / inputs 中指定，或使用 ${brand} 内置变量`)
  }

  const templates = await listTemplates()
  if (!templates.includes(config.template)) {
    throw new Error(`未知模板 "${config.template}"（可用: ${templates.join(", ")}）`)
  }

  const api = config.mock
    ? createMockApi()
    : config.platform === "github"
      ? createGithubApi({
        endpoint: config.endpoint,
        graphqlEndpoint: config.graphqlEndpoint,
        token: config.token,
        timeout: config.timeout,
      })
      : createApi({ endpoint: config.endpoint, token: config.token, timeout: config.timeout })

  if (config.mock) {
    console.log(`[profile-metrics] mock 模式：使用假数据，不请求 ${brand} API`)
  } else if (!config.token) {
    console.warn(`[profile-metrics] 未检测到 ${brand === "GitHub" ? "GITHUB_TOKEN" : "CNB_TOKEN"}，`
      + `${brand} API 将返回 401（GitHub 的 GraphQL 必须带令牌）`)
  }

  const cards = selectCards(config)
  if (!cards.length) {
    throw new Error("没有可配置的卡片：请为每张卡片设置 card_<卡片名>_plugins")
  }

  // 先汇总所有卡片的需求再取数：同一插件 + 同一参数只 prepare 一次。
  // 卡片之间插件互不相交时没有收益，但 calendar / contributions / habits / score 这类
  // 同源插件很容易被分到不同卡片，去重后能省下重复请求。
  const tasks = new Map<string, { plugin: Plugin; options: Record<string, any> }>()
  const plans: CardPlan[] = cards.map(card => {
    const items = resolve(card.plugins).map(plugin => {
      let options: Record<string, any>
      try {
        options = pluginOptions(plugin, cardEnv(card.name))
      } catch (error) {
        return { kind: "error", plugin, message: error instanceof Error ? error.message : String(error) } as PlanItem
      }
      const key = `${plugin.name}:${JSON.stringify(options)}`
      if (!tasks.has(key)) tasks.set(key, { plugin, options })
      return { kind: "task", plugin, key } as PlanItem
    })
    return { card, items }
  })

  console.log(`[profile-metrics] ${plans.length} 张卡片 · ${tasks.size} 次取数（已按插件+参数去重）`)

  // 并发拉取数据：插件间无依赖，总耗时由累加降为最大值。
  // allSettled 保证结果与入参同序，后续按声明顺序渲染，卡片顺序不会抖动。
  const entries = [...tasks.entries()]
  const prepared = await Promise.allSettled(
    entries.map(([, task]) => {
      console.log(`[profile-metrics] 插件 ${task.plugin.name} 开始拉取数据`)
      return task.plugin.prepare({ api, config, utils, options: task.options })
    }),
  )
  const results = new Map(entries.map(([key], index) => [key, prepared[index]]))

  const rendered: Array<{ card: Card; sections: Section[]; warnings: string[] }> = []

  // 渲染阶段的失败也要隔离：此前只有 prepare 被包在 try 里，
  // 模板写错会让整个程序崩溃，与「单个插件失败不影响整体」的设计不符。
  for (const plan of plans) {
    const sections: Section[] = []
    const warnings: string[] = []

    for (const item of plan.items) {
      const plugin = item.plugin

      if (item.kind === "error") {
        console.error(`[profile-metrics] 插件 ${plugin.name} 参数错误: ${item.message}`)
        console.error(`[profile-metrics] ${plugin.name} 参数: ${describeInputs(plugin).join("; ") || "（无）"}`)
        warnings.push(`${plugin.name}: ${item.message}`)
        continue
      }

      const result = results.get(item.key)!

      if (result.status === "rejected") {
        const message = result.reason?.message ?? String(result.reason)
        console.error(`[profile-metrics] 插件 ${plugin.name} 取数失败: ${message}`)
        console.error(`[profile-metrics] ${plugin.name} 参数: ${describeInputs(plugin).join("; ") || "（无）"}`)
        warnings.push(`${plugin.name}: ${message}`)
        continue
      }

      try {
        sections.push(await renderPartial({
          template: config.template,
          plugin,
          data: result.value,
          width: config.width,
          padding: config.padding,
        }))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.error(`[profile-metrics] 插件 ${plugin.name} 渲染失败: ${message}`)
        warnings.push(`${plugin.name}: ${message}`)
      }
    }

    if (!sections.length) {
      console.warn(`[profile-metrics] 卡片 ${plan.card.name} 没有可渲染的插件，已跳过`)
      continue
    }

    rendered.push({ card: plan.card, sections, warnings })
  }

  if (!rendered.length) {
    throw new Error(`没有可渲染的卡片（已尝试: ${cards.map(card => card.name).join(", ")}）`)
  }

  // 页脚两行：时间一行、署名一行（模板按 " · " 拆分），日期格式与上游一致（1 Jan 2027）
  const now = new Date()
  const footer = `Last updated ${utils.formatDate(now)} ${now.toISOString().slice(11, 16)} UTC · profile-metrics for ${brand}`

  // 四张卡各自带统一页脚（设计规范要求），高度都含页脚 24px
  const heights = rendered.map(item => canvasHeight({
    sections: item.sections,
    warnings: item.warnings,
    footer,
    padding: config.padding,
    gap: config.gap,
  }))
  // 并排的卡片高度不齐会让拼图参差：把矮的补到与最高的齐平，内容仍顶对齐
  const minHeight = config.alignHeight && rendered.length > 1 ? Math.max(...heights) : 0
  if (minHeight) {
    console.log(`[profile-metrics] 等高对齐：${rendered.length} 张卡片统一为 ${minHeight}px`)
  }

  const multi = config.cards.length > 0
  const themes = config.themes.length ? config.themes : [config.theme]
  const themed = themes.length > 1
  const outputs: Array<{ name: string; theme: string; file: string; height: number }> = []

  // 单主题沿用旧文件名（<卡片名>.svg / output）；多主题时每版加 -<主题> 后缀
  const fileFor = (cardName: string, theme: string): string => {
    if (multi) return `${config.outputDir}/${cardName}${themed ? `-${theme}` : ""}.svg`
    if (!themed) return config.output
    return config.output.replace(/\.svg$/i, "") + `-${theme}.svg`
  }

  for (const item of rendered) {
    for (const theme of themes) {
      const relative = fileFor(item.card.name, theme)
      const output = path.resolve(process.cwd(), relative)
      await fs.mkdir(path.dirname(output), { recursive: true })

      const { svg, height } = await renderSvg({
        template: config.template,
        sections: item.sections,
        width: config.width,
        theme,
        preset: config.preset,
        accent: config.accent || undefined,
        footer,
        warnings: item.warnings,
        padding: config.padding,
        gap: config.gap,
        minHeight,
      })

      await fs.writeFile(output, svg, "utf8")
      outputs.push({ name: item.card.name, theme, file: relative, height })
      console.log(`[profile-metrics] 已生成 ${relative} (${config.width}x${height}, ${item.sections.length} 个插件, ${config.preset}/${theme}${config.accent ? `, accent ${config.accent}` : ""})`)
    }
  }

  // 拼图所需的两件东西：行间占位图 + 可直接粘进 README 的片段
  if (multi) {
    const dir = path.resolve(process.cwd(), config.outputDir)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, "placeholder.svg"), PLACEHOLDER_SVG, "utf8")

    const byName = new Map<string, Map<string, string>>()
    for (const item of outputs) {
      if (!byName.has(item.name)) byName.set(item.name, new Map())
      byName.get(item.name)!.set(item.theme, item.file)
    }
    // 深浅两版都在时，<picture> 用浅色版做 <img>、深色版做 <source>。
    // CNB 不改写 <source srcset>，深色源必须是绝对 raw 地址；推算不出前缀就不写 <picture>。
    const lightTheme = themes.includes("light") ? "light" : themes[0]
    const hasDark = themes.includes("dark") && lightTheme !== "dark"
    if (themed && hasDark && !config.rawBase) {
      console.warn("[profile-metrics] 已产出深色版但无法推算仓库 raw 地址前缀，embed.md 只保留浅色 <img>："
        + "请设置 PLUGIN_RAW_BASE（如 https://cnb.cool/<owner>/<repo>/-/git/raw/main/）")
    }
    const cards = rendered.map(item => {
      const files = byName.get(item.card.name)!
      const src = files.get(lightTheme) ?? files.get(themes[0])!
      const darkFile = hasDark ? files.get("dark") : undefined
      return {
        name: item.card.name,
        src,
        // rawBase 指向成品最终所在目录，深色源只拼文件名
        darkSrc: darkFile && config.rawBase ? config.rawBase + path.posix.basename(darkFile.replace(/\\/g, "/")) : undefined,
      }
    })
    const embed = buildEmbed(cards, { width: config.width, placeholder: `${config.outputDir}/placeholder.svg` })
    const embedPath = [config.outputDir, "embed.md"].join("/")
    await fs.writeFile(path.join(dir, "embed.md"), `<!-- 由 profile-metrics 生成：整段粘进 README 即可 -->\n${embed}\n`, "utf8")
    console.log(`[profile-metrics] 拼图片段: ${embedPath}`)
  }

  reportUsage(api)

  // 供流水线 exports 导出。多卡片时 svg_path 指向第一张（向后兼容），
  // svg_paths 是全部路径，另有每张卡的 svg_path_<卡片名>（多主题时为 <卡片名>_<主题>）
  const first = outputs[0]
  exportOutput("svg_path", first.file)
  exportOutput("svg_paths", outputs.map(item => item.file).join(","))
  exportOutput("svg_width", String(config.width))
  exportOutput("svg_height", String(first.height))
  for (const item of outputs) {
    const base = `svg_path_${normalize(item.name).toLowerCase()}`
    exportOutput(themed ? `${base}_${item.theme}` : base, item.file)
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(`[profile-metrics] 失败: ${message}`)
  console.error(`[profile-metrics] 可用插件: ${available.join(", ")}`)
  process.exit(1)
})
