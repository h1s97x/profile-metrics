import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { PLACEHOLDER_SVG, buildEmbed } from "../src/embed.ts"

const cards = (...names: string[]) => names.map(name => ({ name, src: `profile-metrics/${name}.svg` }))

describe("buildEmbed", () => {
  test("两张卡左右并排", () => {
    const embed = buildEmbed(cards("general", "repos"), { width: 390 })
    assert.equal(embed, [
      '[<img align="left" width="390" src="profile-metrics/general.svg">](#)',
      '[<img align="right" width="390" src="profile-metrics/repos.svg">](#)',
    ].join("\n"))
  })

  test("多行之间插入占位图；只有一行时不需要", () => {
    const twoRows = buildEmbed(cards("a", "b", "c", "d"), {
      width: 390,
      placeholder: "profile-metrics/placeholder.svg",
    })
    // align=left/right 是浮动布局，行间不清浮动下一行会被挤上来
    assert.equal(twoRows.split('src="profile-metrics/placeholder.svg"').length - 1, 1)
    assert.ok(!twoRows.includes("placeholder") || twoRows.includes('width="100%" height="1"'))

    const oneRow = buildEmbed(cards("a", "b"), { width: 390, placeholder: "profile-metrics/placeholder.svg" })
    assert.ok(!oneRow.includes("placeholder"))
  })

  test("奇数张卡时最后一张单独成行", () => {
    const embed = buildEmbed(cards("a", "b", "c"), { width: 390 })
    const lines = embed.split("\n\n")
    assert.equal(lines.length, 2)
    assert.match(lines[1], /align="left"/)
    assert.ok(!lines[1].includes('align="right"'))
  })

  test("单张卡不加 align", () => {
    const embed = buildEmbed(cards("only"), { width: 390 })
    assert.equal(embed, '[<img width="390" src="profile-metrics/only.svg">](#)')
  })

  test("给了深色源时每张卡包进 <picture>，浅色作 <img>、深色作 source", () => {
    const themed = cards("general", "repos").map(card => ({ ...card, darkSrc: card.src.replace(".svg", "-dark.svg") }))
    const embed = buildEmbed(themed, { width: 390 })
    assert.equal(embed, [
      "<picture>",
      '  <source media="(prefers-color-scheme: dark)" srcset="profile-metrics/general-dark.svg">',
      '  <img align="left" width="390" src="profile-metrics/general.svg">',
      "</picture>",
      "<picture>",
      '  <source media="(prefers-color-scheme: dark)" srcset="profile-metrics/repos-dark.svg">',
      '  <img align="right" width="390" src="profile-metrics/repos.svg">',
      "</picture>",
    ].join("\n"))
  })

  test("没有卡片时返回空串", () => {
    assert.equal(buildEmbed([], { width: 390 }), "")
  })

  test("占位图是合法且可拉伸的 SVG", () => {
    assert.match(PLACEHOLDER_SVG, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
    // 拉伸到 width:100% / height:1 时必须关掉等比缩放，否则会塌成 1×1
    assert.match(PLACEHOLDER_SVG, /preserveAspectRatio="none"/)
  })
})
