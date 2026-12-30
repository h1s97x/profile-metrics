/**
 * README 拼图片段生成。
 *
 * 上游 metrics 的呈现形态不是「一张长图」，而是多张 ~390px 的独立卡片，
 * 在 README 里用 `align="left"` / `align="right"` 两两并排，行间插一条 1px 占位图。
 * 所以产物里除了 SVG 本身，还要给出能直接粘进 README 的那段标记。
 *
 * 一次产出深浅两版时，每张卡包进 `<picture>`：`<source media="(prefers-color-scheme: dark)">`
 * 指向深色版、`<img>` 指向浅色版，读者系统配色是深色就自动切深色。
 * 注意：CNB 只改写 `<img src>` 的地址，`<source srcset>` 原样保留，
 * 因此 darkSrc 必须是绝对地址（由 index.ts 用仓库 raw 地址前缀拼好）。
 */

export interface EmbedCard {
  name: string
  /** README 中引用的图片地址（浅色版；单主题时就是唯一一版） */
  src: string
  /** 深色版绝对地址；给了就包进 <picture>，不给就只是普通 <img> */
  darkSrc?: string
}

export interface EmbedOptions {
  /** 卡片显示宽度，两列拼图时约为 README 内容区的一半 */
  width: number
  /** 占位图路径；缺省则不加（单行时也不需要） */
  placeholder?: string
}

/**
 * 行间占位图。
 *
 * `align=left/right` 是浮动布局，两行之间没有清浮动的元素时，
 * 下一行的卡片会被上一行挤到同一行上。上游用一张外部托管的高 1px 的图解决；
 * 这里直接随产物生成一张，避免依赖外部地址（README 里也是相对路径引用）。
 */
export const PLACEHOLDER_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="1" '
  + 'preserveAspectRatio="none" viewBox="0 0 1 1"><rect width="1" height="1" fill="none"/></svg>'

/** 生成可直接粘进 README 的片段 */
export function buildEmbed(cards: EmbedCard[], { width, placeholder }: EmbedOptions): string {
  if (!cards.length) return ""

  const link = (card: EmbedCard, align?: "left" | "right"): string => {
    const attrs = `${align ? ` align="${align}"` : ""} width="${width}" src="${card.src}"`
    if (!card.darkSrc) {
      return align ? `[<img${attrs}>](#)` : `[<img width="${width}" src="${card.src}">](#)`
    }
    return [
      "<picture>",
      `  <source media="(prefers-color-scheme: dark)" srcset="${card.darkSrc}">`,
      `  <img${attrs}>`,
      "</picture>",
    ].join("\n")
  }

  // 只有一张卡片时不必浮动，按块级元素渲染即可；落单的最后一张仍要 align=left 占住左列
  const single = cards.length === 1

  const rows: string[] = []
  for (let index = 0; index < cards.length; index += 2) {
    const pair = cards.slice(index, index + 2)
    rows.push(
      pair.length === 2
        ? `${link(pair[0], "left")}\n${link(pair[1], "right")}`
        : link(pair[0], single ? undefined : "left"),
    )
  }

  // 只有一行时不需要占位图：没有后续行会被挤上来
  if (!placeholder || rows.length < 2) return rows.join("\n\n")
  return rows.join(`\n\n[<img width="100%" height="1" src="${placeholder}">](#)\n\n`)
}
