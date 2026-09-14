/**
 * 跨模块共享的类型定义。
 *
 * 只含类型、不含运行时代码 —— 各模块可用 `import type` 引用，
 * 因此不会引入运行时循环依赖，也不会影响 Node 的类型剥离。
 */

import type * as Utils from "./utils.ts"
import type { Api } from "./api.ts"

/** 全局参数（PLUGIN_* 环境变量解析结果） */
export interface Config {
  username: string
  token: string
  endpoint: string
  template: string
  plugins: string[]
  output: string
  theme: string
  width: number
  padding: number
  gap: number
  mock: boolean
  timeout: number
}

/**
 * 插件 prepare 实际只依赖这几个字段。
 * 取其子集而非完整 Config，测试里就无需构造 token / plugins 等无关字段。
 */
export type PluginConfig = Pick<Config, "username" | "width" | "timeout">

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
