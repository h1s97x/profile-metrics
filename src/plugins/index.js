import base from "./base.js"
import calendar from "./calendar.js"
import stacks from "./stacks.js"

/** 插件注册表：新增插件在此登记，并按 PLUGIN_PLUGINS 顺序渲染 */
export const registry = {
  base,
  calendar,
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
