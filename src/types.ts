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

/**
 * 仓库行：repositories / stars / activity / pinned 四个插件共用的行结构。
 *
 * 上游 lowlighter/metrics 里这四块用的是同一个 `.repository` 片段
 * （图标 + 名称 + 日期 / 描述行 / 计数行），差别只在「标题行右侧写什么日期」。
 * 因此行结构收敛到一处：插件只决定「取哪一行、日期写什么」，
 * 版式由模板统一处理，四个插件不再各写一份而逐渐漂移。
 *
 * 放在 types.ts 而非某个插件里：渲染层的 `src/svg.ts` 也要用它画行，
 * 而渲染层不允许依赖具体插件。
 */
export interface RepoRow {
  /** 展示名：自己的仓库用 name，Star 的仓库用 owner/name */
  label: string
  /** 仓库描述；空串表示不渲染描述行（行高随之变小） */
  description: string
  language: string
  /** 语言色（已过白名单，非法值回退中性灰） */
  color: string
  license: string
  /** Star 数（已格式化） */
  stars: string
  /** fork 数（已格式化） */
  forks: string
  /** 开放 issue 数（已格式化）；`undefined` = 数据源给不出精确值，不展示 */
  issues?: string
  /** 开放 PR 数（已格式化）；`undefined` = 数据源给不出，不展示 */
  pulls?: string
  /** 是否为 fork：只有 GitHub GraphQL 给得出，CNB 无此字段时恒为 false */
  fork: boolean
  /** 标题行右侧的日期（已格式化）；空串表示没有 */
  date: string
  /** 日期前缀：updated / created / starred */
  dateLabel: string
  /** 该行占用的高度（设计单位）：有描述 56，无描述 40 */
  height: number
}
