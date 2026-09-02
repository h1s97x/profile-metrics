import base from "./base/index.js"
import calendar from "./calendar/index.js"
import pinned from "./pinned/index.js"
import stacks from "./stacks/index.js"

/** 插件注册表：新增插件在此登记，并按 PLUGIN_PLUGINS 顺序渲染 */
export const registry = {
  base,
  calendar,
  pinned,
  stacks,
}

export const available = Object.keys(registry)

export function resolve(names) {
  const unknown = names.filter(name => !(name in registry))
  if (unknown.length) {
    throw new Error(`未知插件: ${unknown.join(", ")}（可用: ${available.join(", ")}）`)
  }
  return [...new Set(names)].map(name => registry[name])
}

/**
 * 加载全部插件（供文档生成等工具使用）。
 * @returns {Array<{name: string, plugin: object}>}
 */
export async function loadAll() {
  const entries = Object.entries(registry)
  return entries.map(([name, plugin]) => ({ name, plugin }))
}
