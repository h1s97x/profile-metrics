import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { compact, formatDate, formatNumber, toDataUri } from "../src/utils.ts"
import { captureConsole, fakeResponse, stubFetch } from "./helpers.ts"

const PLACEHOLDER_PREFIX = "data:image/svg+xml;base64,"

describe("formatNumber", () => {
  test("小于 1000 原样输出", () => {
    assert.equal(formatNumber(0), "0")
    assert.equal(formatNumber(42), "42")
    assert.equal(formatNumber(999), "999")
  })

  test("千 / 百万 / 十亿缩写", () => {
    assert.equal(formatNumber(1000), "1k")
    assert.equal(formatNumber(1234), "1.2k")
    assert.equal(formatNumber(1_500_000), "1.5M")
    assert.equal(formatNumber(1e9), "1B")
  })

  test("小数部分为 0 时去掉尾零", () => {
    assert.equal(formatNumber(2000), "2k")        // 2.0 -> 2
    assert.equal(formatNumber(123_456), "123.5k") // 保留一位非零小数
  })

  test("非数字返回占位符而不是 NaN", () => {
    assert.equal(formatNumber("abc"), "?")
    assert.equal(formatNumber(undefined), "?")
    // Number(null) 是 0，与缺失字段的 ?? 0 口径一致
    assert.equal(formatNumber(null), "0")
  })
})

describe("formatDate", () => {
  test("ISO 时间转 YYYY-MM-DD", () => {
    assert.equal(formatDate("2024-03-05T12:34:56Z"), "2024-03-05")
  })

  test("非法或空输入返回空串，避免模板里出现 Invalid Date", () => {
    assert.equal(formatDate(""), "")
    assert.equal(formatDate(undefined), "")
    assert.equal(formatDate("not-a-date"), "")
  })
})

describe("compact", () => {
  test("去除空项", () => {
    assert.deepEqual(compact([1, "", null, "a", 0, undefined, false]), [1, "a"])
  })
})

describe("toDataUri", () => {
  test("空地址回退占位图", async () => {
    assert.ok((await toDataUri("")).startsWith(PLACEHOLDER_PREFIX))
    assert.ok((await toDataUri(undefined)).startsWith(PLACEHOLDER_PREFIX))
  })

  test("data: 开头的地址原样返回（mock 头像走的就是这条路）", async () => {
    const uri = "data:image/png;base64,AAAA"
    assert.equal(await toDataUri(uri), uri)
  })

  test("远程图片转 base64", async () => {
    const restore = stubFetch(async () => fakeResponse({ type: "image/png", body: Buffer.from("hello") }))
    try {
      const uri = await toDataUri("https://example.com/a.png")
      assert.equal(uri, `data:image/png;base64,${Buffer.from("hello").toString("base64")}`)
    } finally {
      restore()
    }
  })

  test("非图片响应回退占位图（不能把 HTML 错误页内联进 SVG）", async () => {
    const restore = stubFetch(async () => fakeResponse({ type: "text/html", body: Buffer.from("<html>") }))
    const { output, result } = await captureConsole(["warn"], async () => {
      const uri = await toDataUri("https://example.com/avatar")
      restore()
      return uri
    })
    assert.ok(result.startsWith(PLACEHOLDER_PREFIX))
    assert.match(output.join("\n"), /非图片响应/)
  })

  test("超过体积上限回退占位图，避免 SVG 过大", async () => {
    const restore = stubFetch(async () => fakeResponse({ type: "image/png", body: Buffer.alloc(256 * 1024 + 1) }))
    const { output, result } = await captureConsole(["warn"], async () => {
      const uri = await toDataUri("https://example.com/big.png")
      restore()
      return uri
    })
    assert.ok(result.startsWith(PLACEHOLDER_PREFIX))
    assert.match(output.join("\n"), /图片过大/)
  })

  test("请求失败或 HTTP 错误回退占位图，不抛异常", async () => {
    for (const implementation of [
      async () => fakeResponse({ ok: false, status: 404, type: "text/plain", body: Buffer.from("nope") }),
      async () => {
        throw new Error("network down")
      },
    ]) {
      const restore = stubFetch(implementation)
      const { result } = await captureConsole(["warn"], async () => {
        const uri = await toDataUri("https://example.com/x.png")
        restore()
        return uri
      })
      assert.ok(result.startsWith(PLACEHOLDER_PREFIX))
    }
  })
})
