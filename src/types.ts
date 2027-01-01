/**
 * 跨模块共享的类型定义。
 *
 * 只含类型、不含运行时代码 —— 各模块可用 `import type` 引用，
 * 因此不会引入运行时循环依赖，也不会影响 Node 的类型剥离。
 */

import type * as Utils from "./utils.ts"
import type { Api } from "./api.ts"

/**
 * 一张卡片。
 *
 * 上游 metrics 的形态不是「一张长图」，而是多个独立的 SVG，
 * README 里用 align=left/right 两两并排拼成两列。
 * 因此卡片是输出的单位：每张卡有自己的插件列表。
 */
export interface Card {
  /** 卡片名：同时用作输出文件名与卡片级参数的环境变量前缀 */
  name: string
  plugins: string[]
}

/** 数据源平台：决定用哪套适配器与哪套默认凭据 */
export type Platform = "cnb" | "github"

/** 全局参数（PLUGIN_* 环境变量解析结果） */
export interface Config {
  /** 数据源平台（cnb / github） */
  platform: Platform
  username: string
  token: string
  endpoint: string
  /** GitHub GraphQL 服务地址（仅 github 平台使用） */
  graphqlEndpoint: string
  template: string
  plugins: string[]
  /** 卡片列表；为空表示单卡片模式（沿用 plugins / output） */
  cards: Card[]
  output: string
  /** 多卡片模式的输出目录 */
  outputDir: string
  /** 同批卡片统一高度（取最大值，短的补白） */
  alignHeight: boolean
  theme: string
  /** 主题预设：github / tokyonight / gruvbox / radical / transparent */
  preset: string
  /** 自定义主色（#rgb/#rrggbb）；空串表示沿用预设强调色 */
  accent: string
  /** 要产出的主题模式列表（light / dark），至少一项；多于一项时每张卡产出多份 SVG */
  themes: string[]
  /** 成品卡片所在目录的对外 raw 地址前缀（含结尾斜杠），用于 <picture> 的深色源；未知时为空串 */
  rawBase: string
  width: number
  padding: number
  gap: number
  mock: boolean
  timeout: number
}

/**
 * 插件 prepare 实际只依赖这几个字段。
 * 取其子集而非完整 Config，测试里就无需构造 token / plugins 等无关字段。
 *
 * `mock` 可选：第三方插件（如 steam）不依赖 CNB 的 `api` 数据源，
 * 需要它来判断是否用假数据 —— 测试构造的 config 不传 mock 时走真实路径。
 *
 * `platform` 可选：缺省按 cnb 处理 —— 第三方插件与既有调用方不必显式传。
 * 插件用它做口径降级（如 GitHub 没有活跃分、没有团队列表接口）。
 */
export type PluginConfig = Pick<Config, "username" | "width" | "timeout"> & {
  platform?: Platform
  mock?: boolean
}

export type InputType = "string" | "number" | "boolean" | "array"

/** 插件参数的声明式描述（inputs 中的单项） */
export interface InputSpec {
  type?: InputType
  default?: unknown
  /** 枚举候选值；array 类型表示「每个可选元素」 */
  values?: readonly string[]
  min?: number
  max?: number
  description?: string
}

export type Inputs = Record<string, InputSpec>

/** 布局参数的合法区间（min/max）与回落值（default） */
export interface LayoutSpec {
  min: number
  max: number
  default: number
}

/** 渲染所需的最小插件契约：名字 + 声明高度 */
export interface RenderTarget<TData = any> {
  name: string
  height(data: TData): number
}

export interface PluginContext {
  api: Api
  config: PluginConfig
  utils: typeof Utils
  options: Record<string, any>
}

/** 一个插件：自描述参数 + 取数 + 声明高度 */
export interface Plugin<TData = any> extends RenderTarget<TData> {
  name: string
  inputs?: Inputs
  prepare(context: PluginContext): Promise<TData>
}

/** 渲染出的片段：html 与它声明的像素高度 */
export interface Section<TData = any> {
  html: string
  height: number
  name?: string
  data?: TData
}
