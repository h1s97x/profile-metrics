import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { createApi } from "../src/api.ts"
import { stubFetch } from "./helpers.ts"

/** 带 json() 的最小 Response 替身（helpers.fakeResponse 只有 text/arrayBuffer） */
const jsonResponse = (body: unknown, status = 200): Response =>
  ({
    ok: status < 400,
    status,
    statusText: status < 400 ? "OK" : "Error",
    headers: { get: () => "application/json" },
    text: async () => JSON.stringify(body),
    json: async () => body,
  }) as unknown as Response

describe("createApi 请求级缓存", () => {
  test("同一 URL 只发一次网络请求，usage 记录 calls / fetches", async () => {
    let fetches = 0
    const restore = stubFetch(async () => {
      fetches += 1
      return jsonResponse({ value: 1 })
    })

    try {
      const api = createApi({ endpoint: "https://api.cnb.cool", token: "t" })
      const [first, second] = await Promise.all([
        api.request("/users/u/calendar", { query: { year: 2025 } }),
        api.request("/users/u/calendar", { query: { year: 2025 } }),
      ])

      assert.deepEqual(first, { value: 1 })
      assert.equal(second.value, 1)
      assert.equal(fetches, 1)

      const usage = api.usage?.() ?? []
      assert.equal(usage[0].pathname, "/users/u/calendar")
      assert.equal(usage[0].calls, 2)
      assert.equal(usage[0].fetches, 1)
    } finally {
      restore()
    }
  })

  test("参数不同 → URL 不同 → 缓存不命中", async () => {
    let fetches = 0
    const restore = stubFetch(async () => {
      fetches += 1
      return jsonResponse({})
    })

    try {
      const api = createApi({ endpoint: "https://api.cnb.cool", token: "t" })
      await Promise.all([
        api.request("/users/u/repos", { query: { page: 1 } }),
        api.request("/users/u/repos", { query: { page: 2 } }),
      ])
      assert.equal(fetches, 2)
    } finally {
      restore()
    }
  })

  test("失败的请求不入缓存，下次调用重试", async () => {
    let fetches = 0
    const restore = stubFetch(async () => {
      fetches += 1
      return jsonResponse({ error: "boom" }, fetches === 1 ? 500 : 200)
    })

    try {
      const api = createApi({ endpoint: "https://api.cnb.cool", token: "t" })
      await assert.rejects(api.request("/users/u/calendar"))
      const ok = await api.request("/users/u/calendar")
      assert.deepEqual(ok, { error: "boom" })
      assert.equal(fetches, 2)
    } finally {
      restore()
    }
  })
})
