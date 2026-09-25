import type { Plugin } from "../types.ts"

import achievements from "./achievements/index.ts"
import activity from "./activity/index.ts"
import base from "./base/index.ts"
import calendar from "./calendar/index.ts"
import contributions from "./contributions/index.ts"
import groups from "./groups/index.ts"
import habits from "./habits/index.ts"
import people from "./people/index.ts"
import pinned from "./pinned/index.ts"
import repositories from "./repositories/index.ts"
import score from "./score/index.ts"
import stacks from "./stacks/index.ts"
import stars from "./stars/index.ts"
import steam from "./steam/index.ts"
import streaks from "./streaks/index.ts"

/** 插件注册表：新增插件在此登记，并按 PLUGIN_PLUGINS 顺序渲染 */
export const registry: Record<string, Plugin> = {
  base,
  achievements,
  activity,
  calendar,
  contributions,
  groups,
  habits,
  people,
  pinned,
  repositories,
  score,
  stacks,
  stars,
  steam,
  streaks,
}

export const available: string[] = Object.keys(registry)

export function resolve(names: string[]): Plugin[] {
  const unknown = names.filter(name => !(name in registry))
  if (unknown.length) {
    throw new Error(`未知插件: ${unknown.join(", ")}（可用: ${available.join(", ")}）`)
  }
  return [...new Set(names)].map(name => registry[name])
}

/**
 * 加载全部插件（供文档生成等工具使用）。
 */
export async function loadAll(): Promise<Array<{ name: string; plugin: Plugin }>> {
  const entries = Object.entries(registry)
  return entries.map(([name, plugin]) => ({ name, plugin }))
}
