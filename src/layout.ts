/**
 * 设计坐标系。
 *
 * 所有插件的高度、行距与字号都在 390 这个「设计宽度」下声明（高度契约按设计单位累加）。
 * 输出宽度默认 480（与上游 lowlighter/metrics 的卡片宽度一致），两者之间用一个统一的
 * 缩放系数衔接：渲染器把整块内容包进 scale(k)，插件与片段不需要知道输出宽度是多少。
 *
 * 唯一的例外是「按绝对像素排布」的细节 —— 上游在 480px 下的计数行是 13px、日期是 10px，
 * 片段用 scale 把它们换算回设计坐标系（13 / scale），放大后正好落回上游的观感。
 */
export const DESIGN_WIDTH = 390

/**
 * 输出宽度 → 设计坐标系的缩放系数；非法宽度按 1（不缩放）处理。
 *
 * 保留 6 位小数：既避免 SVG 里出现 1.2307692307692308 这类噪声，
 * 也保证 classic 与 terminal 两个模板用同一个系数算出的高度一致。
 */
export function scaleFor(width: number): number {
  const value = Number(width)
  if (!Number.isFinite(value) || value <= 0) return 1
  return Math.round((value / DESIGN_WIDTH) * 1e6) / 1e6
}
