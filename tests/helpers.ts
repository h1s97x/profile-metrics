/**
 * 测试辅助。
 *
 * 用 Node 内置 test runner（node:test），不引入 jest ——
 * 上游 lowlighter/metrics 用 jest + js-yaml，是因为它要跑 50+ 插件 × 4 个模板的
 * YAML 用例矩阵；我们规模小得多，内置 runner 足够，且保持"无测试依赖"。
 *
 * TS 源码由 Node 原生类型剥离直接执行，因此这里同样保持零构建。
 */

import { spawnSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { createMockApi } from "../src/mock.ts"
import type { Api } from "../src/api.ts"
import type { Inputs } from "../src/types.ts"

export type Env = Record<string, string | undefined>

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
export const CLI = path.join(ROOT, "src", "index.ts")

/** config.ts 会读这些环境变量，测试前需清干净，避免宿主环境污染 */
const CNB_ENV_KEYS = ["CNB_BUILD_USER", "CNB_REPO_SLUG", "CNB_TOKEN", "CNB_API_ENDPOINT", "CNB_BRANCH"]
/**
 * GitHub Actions 的内置变量同样会左右平台推断：
 * 在 Actions 里跑测试时若不清掉，detectPlatform 会把默认平台从 cnb 翻成 github。
 */
const GITHUB_ENV_KEYS = [
  "GITHUB_ACTIONS", "GITHUB_REPOSITORY", "GITHUB_REF", "GITHUB_REF_NAME", "GITHUB_ACTOR",
  "GITHUB_TOKEN", "GH_TOKEN", "GITHUB_API_URL", "GITHUB_GRAPHQL_URL", "GITHUB_OUTPUT",
]
const PLUGIN_ENV_KEYS = [
  "PLUGIN_USERNAME", "PLUGIN_TOKEN", "PLUGIN_TEMPLATE", "PLUGIN_PLUGINS",
  "PLUGIN_OUTPUT", "PLUGIN_THEME", "PLUGIN_WIDTH", "PLUGIN_MOCK", "PLUGIN_TIMEOUT",
  "PLUGIN_CARDS", "PLUGIN_OUTPUT_DIR", "PLUGIN_ALIGN_HEIGHT", "PLUGIN_PADDING", "PLUGIN_GAP",
  "PLUGIN_PRESET", "PLUGIN_ACCENT", "PLUGIN_THEMES", "PLUGIN_RAW_BASE",
  "PLUGIN_PLATFORM", "PLUGIN_ENDPOINT", "PLUGIN_GRAPHQL_ENDPOINT",
]

/** 生成一份「清空的 config 环境变量 + 指定覆盖值」 */
export function cleanEnv(vars: Env = {}): Env {
  const out: Env = {}
  for (const key of [...CNB_ENV_KEYS, ...GITHUB_ENV_KEYS, ...PLUGIN_ENV_KEYS]) out[key] = undefined
  return { ...out, ...vars }
}

/**
 * 在受控环境变量下执行 fn，结束后恢复。
 * 值为 undefined 表示删除该变量。
 */
export async function withEnv<T>(vars: Env, fn: () => T | Promise<T>): Promise<T> {
  const saved = new Map<string, string | undefined>()
  for (const [key, value] of Object.entries(vars)) {
    saved.set(key, process.env[key])
    if (value === undefined) delete process.env[key]
    else process.env[key] = String(value)
  }
  try {
    return await fn()
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

/** 捕获 console 输出（不打印），返回 { output, result } */
export async function captureConsole<T>(
  methods: string[],
  fn: () => T | Promise<T>,
): Promise<{ output: string[]; result: T }> {
  const output: string[] = []
  const target = console as unknown as Record<string, (...args: unknown[]) => void>
  const originals = methods.map(name => [name, target[name]] as const)
  for (const name of methods) {
    target[name] = (...args: unknown[]) => output.push(args.map(String).join(" "))
  }
  try {
    return { output, result: await fn() }
  } finally {
    for (const [name, original] of originals) target[name] = original
  }
}

/** 替换 globalThis.fetch，返回还原函数 */
export function stubFetch(implementation: typeof fetch): () => void {
  const original = globalThis.fetch
  globalThis.fetch = implementation
  return () => {
    globalThis.fetch = original
  }
}

export interface FakeResponseOptions {
  ok?: boolean
  status?: number
  type?: string
  body?: Buffer
}

/** 最小可用的 fetch Response 替身 */
export function fakeResponse({
  ok = true,
  status = 200,
  type = "image/png",
  body = Buffer.from("png"),
}: FakeResponseOptions = {}): Response {
  return {
    ok,
    status,
    statusText: ok ? "OK" : "Error",
    headers: { get: () => type },
    text: async () => body.toString("utf8"),
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
  } as unknown as Response
}

/** 基于 mock 数据源覆盖部分方法，用于构造确定性场景 */
export const makeApi = (overrides: Partial<Api> = {}): Api => ({ ...createMockApi(), ...overrides })

/** 取插件 inputs 的默认值，等价于"用户没配任何参数" */
export function defaultOptions(plugin: { inputs?: Inputs }): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(plugin.inputs ?? {}).map(([name, spec]) => [name, spec.default]),
  )
}

export interface RunNodeOptions {
  args?: string[]
  env?: Env
  cwd?: string
  timeout?: number
}

export interface RunNodeResult {
  code: number | null
  stdout: string
  stderr: string
}

/** 以子进程运行某个 node 脚本；默认隔离宿主的 PLUGIN_/CNB_/GITHUB_ 变量 */
export function runNode(file: string, { args = [], env = {}, cwd = ROOT, timeout = 60000 }: RunNodeOptions = {}): RunNodeResult {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(?:PLUGIN_|CNB_|GITHUB_|GH_)/.test(key)),
  ) as Env
  const result = spawnSync(process.execPath, [file, ...args], {
    cwd,
    env: { ...inherited, ...env },
    encoding: "utf8",
    timeout,
  })
  if (result.error) throw result.error
  return { code: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" }
}

/** 以子进程运行插件入口，模拟流水线调用 */
export function runCli({ env = {}, cwd = ROOT }: { env?: Env; cwd?: string } = {}): RunNodeResult {
  return runNode(CLI, { env, cwd })
}

/** 从 CLI 输出中解析 ##[set-output key=value] */
export function parseSetOutput(stdout: string): Record<string, string> {
  return Object.fromEntries(
    [...stdout.matchAll(/##\[set-output (\w+)=(.*)\]/g)].map(match => [match[1], match[2]]),
  )
}

/** 今天/昨天的 YYYYMMDD，与 CNB 日历接口的 key 口径一致 */
export function dateKey(offsetDays = 0): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return date.toISOString().slice(0, 10).replace(/-/g, "")
}
