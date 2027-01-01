import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { compact, formatDate, formatNumber, formatPercent, toDataUri } from "../src/utils.ts"
import { captureConsole, fakeResponse, stubFetch } from "./helpers.ts"

const PLACEHOLDER_PREFIX = "data:image/svg+xml;base64,"

describe("formatNumber", () => {
  test("小于 1000 原样输出", () => {
    assert.equal(formatNumber(0), "0")
    assert.equal(formatNumber(42), "42")
    assert.equal(formatNumber(999), "999")
  })

  test("千 / 百万 / 十亿缩写，单位小写（与上游 lowlighter/metrics 一致）", () => {
    assert.equal(formatNumber(1000), "1k")
    assert.equal(formatNumber(1234), "1.23k")
    assert.equal(formatNumber(1_500_000), "1.50m")
    assert.equal(formatNumber(1e9), "1b")
  })

  test("数值部分最多 4 个字符，且不去尾零", () => {
    assert.equal(formatNumber(2000), "2k")          // 2.00 -> 2
    assert.equal(formatNumber(7100), "7.10k")       // 上游保留尾零
    assert.equal(formatNumber(31_800), "31.8k")
    assert.equal(formatNumber(229_000), "229k")     // 229.00 截到 4 字符 -> "229."
    assert.equal(formatNumber(123_456), "123k")     // 123.46 截到 4 字符 -> "123."
  })

  test("非数字返回占位符而不是 NaN", () => {
    assert.equal(formatNumber("abc"), "?")
    assert.equal(formatNumber(undefined), "?")
    // Number(null) 是 0，与缺失字段的 ?? 0 口径一致
    assert.equal(formatNumber(null), "0")
  })
})

describe("formatPercent", () => {
  test("去掉小数末尾的 0 与孤立小数点", () => {
    assert.equal(formatPercent(40), "40%")
    assert.equal(formatPercent(12.5), "12.5%")
    assert.equal(formatPercent(7.1), "7.1%")
    assert.equal(formatPercent(0), "0%")
  })

  test("最多保留两位小数", () => {
    assert.equal(formatPercent(33.3333), "33.33%")
    assert.equal(formatPercent(66.6666), "66.67%")
  })

  test("非数字返回占位符", () => {
    assert.equal(formatPercent("abc"), "?")
  })
})

describe("formatDate", () => {
  test("ISO 时间转 en-GB 的 5 Mar 2024（按 UTC 取值）", () => {
    assert.equal(formatDate("2024-03-05T12:34:56Z"), "5 Mar 2024")
    // 不随本机时区漂移
    assert.equal(formatDate("2024-01-01T00:30:00Z"), "1 Jan 2024")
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
