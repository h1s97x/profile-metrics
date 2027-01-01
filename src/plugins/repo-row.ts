/**
 * 仓库行的共用构造：repositories / stars / activity / pinned 四个插件都从这里出数据。
 *
 * 上游 lowlighter/metrics 的这四块用的是同一个 `.repository` 片段
 * （图标 + 名称 + 日期、描述行、计数行），差别只在「标题行右侧写什么日期」。
 * 字段与行高收敛在这里，四个插件不再各写一份，避免版式漂移。
 *
 * 「不造数据」的边界：
 * - Star / fork 计数：两个平台的仓库对象都有，缺失时按 0 展示（与上游一致）
 * - issue / PR 计数：只有拿到**精确值**才展示；GitHub REST 的 `open_issues_count`
 *   含 PR，未补齐前不当成 issue 数（`issue_count_includes_prs` 标记）
 * - fork 标记：只有 GitHub GraphQL 给得出，CNB 恒为 false
 */

import type { Api, Repo } from "../api.ts"
import type { RepoRow } from "../types.ts"
import type * as Utils from "../utils.ts"

/** 有描述行的行高（设计单位）：名称行 20 + 描述行 18 + 计数行 18 */
export const ROW_WITH_DESC = 56
/** 无描述行的行高：名称行 20 + 计数行 18 + 余量 2 */
export const ROW_NO_DESC = 40
/** 行间距（上游 `.repository { margin: 6px 0 }`） */
export const ROW_GAP = 6
/** 区块上下内边距 */
export const ROW_PADDING = 8
/** 标题行高度 */
export const ROW_TITLE = 24
/** 空列表时的提示行高度 */
export const ROW_EMPTY = 24
/** 语言色非法时的中性灰 */
export const OTHER_COLOR = "#8b949e"

export interface RepoRowOptions {
  /** 展示名：自己的仓库用 name，Star 的仓库用 owner/name */
  label: string
  /** 日期前缀：updated / created / starred */
  dateLabel: string
  /** 已格式化的日期；空串表示不写日期 */
  date: string
  /** 是否渲染描述行（插件参数 description） */
  showDescription?: boolean
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value)

/**
 * 仓库对象 → 行数据。
 *
 * 计数一律用 `utils.formatNumber` 格式化（与上游同一套缩写规则）；
 * 拿不到精确值的项返回 `undefined`，模板据此不占位 —— 不造数据。
 */
export function repoRow(repo: Partial<Repo>, utils: typeof Utils, options: RepoRowOptions): RepoRow {
  const { label, dateLabel, date, showDescription = true } = options
  const description = showDescription ? String(repo.description ?? "").trim() : ""

  // GitHub REST 的 open_issues_count 含 PR：未补齐精确值前不当成 issue 数展示
  const issues = !repo.issue_count_includes_prs && isCount(repo.open_issue_count)
    ? utils.formatNumber(repo.open_issue_count)
    : undefined
  const pulls = isCount(repo.open_pull_request_count)
    ? utils.formatNumber(repo.open_pull_request_count)
    : undefined

  return {
    label,
    description,
    language: repo.languages?.language ?? "",
    // 颜色会插进 style 属性，必须过白名单
    color: utils.safeColor(repo.languages?.color, OTHER_COLOR),
    license: repo.license ?? "",
    stars: utils.formatNumber(repo.star_count ?? 0),
    forks: utils.formatNumber(repo.fork_count ?? 0),
    issues,
    pulls,
    fork: repo.is_fork === true,
    date,
    dateLabel,
    height: description ? ROW_WITH_DESC : ROW_NO_DESC,
  }
}

/**
 * 区块高度 = 上下内边距 + 标题行 + 各行（行高 + 行间距）；空列表时给一行提示。
 *
 * 与 partial 的排布一一对应：正文从 `ROW_PADDING + ROW_TITLE` 开始，每行占
 * `height + ROW_GAP`，因此声明值与实际占用一致（高度契约）。
 */
export function rowsHeight(rows: RepoRow[]): number {
  const body = rows.length
    ? rows.reduce((sum, row) => sum + row.height + ROW_GAP, 0)
    : ROW_EMPTY
  return ROW_PADDING * 2 + ROW_TITLE + body
}

/**
 * 为「已经筛出来要展示的这几行」补齐列表接口拿不到的精确计数。
 *
 * 补齐失败不抛错（否则整个插件会变成告警块）：保留列表接口的原样字段，
 * 此时 GitHub 侧不展示 issue / PR 计数，并在日志里说明原因。
 */
export async function enrichRepos(api: Api, repos: Repo[]): Promise<Repo[]> {
  if (!repos.length || typeof api.enrichRepos !== "function") return repos
  try {
    return await api.enrichRepos(repos)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[profile-metrics] 仓库计数补齐失败，改用列表接口的原始字段: ${message}`)
    return repos
  }
}
